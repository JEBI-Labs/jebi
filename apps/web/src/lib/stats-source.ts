/**
 * The I/O behind GET /api/stats*: JebiRouter events from GIWA Sepolia and the cards / verified-runs
 * ledger from the database, cached in memory per instance (lib/stats.ts does the arithmetic).
 *
 *  - Router events are read with eth_getLogs in block chunks, from the router's deployment block
 *    (contracts/deployments/giwa-sepolia.json) on the first request, then incrementally from the last
 *    block seen (re-reading a short window, so a reorged head cannot leave a dropped event behind).
 *  - A snapshot is rebuilt at most every TTL_MS; concurrent requests share one refresh.
 *  - Fail soft: when the RPC fails, the last good router events are served with `stale: true` and
 *    the time they were read; the database part is refreshed independently.
 */
import { parseAbi, type PublicClient } from 'viem';
import { CHAIN_ID, JEBI_DEPLOYMENTS, JEBI_ROUTER_ABI, KNOWN_TOKEN_SYMBOLS, SEED_BLOCKS, blockRegistry } from '@jebi/core';
import { prisma } from './db';
import { giwaClient, router } from './server-config';
import { safeStageSummaries } from './call-logic';
import { logEvent } from './log';
import {
  aggregate, cardIdOfShortId, decodeRouterLog, seedAssetMeta,
  type Aggregate, type AssetMeta, type LedgerRun, type RawLog, type RouterRun, type StatsCard,
} from './stats';

/** JebiRouter's deployment block (contracts/deployments/giwa-sepolia.json, checked by test/stats.test.ts). */
export const ROUTER_DEPLOY_BLOCK = 42_618_732;
/** Snapshot lifetime. The dashboard polls every ~25 s; one chain refresh serves everyone. */
export const TTL_MS = 30_000;
/** Blocks per eth_getLogs request (halved on an RPC error, down to MIN_CHUNK). */
export const CHUNK = 10_000;
const MIN_CHUNK = 500;
/** Blocks re-read at the head on every incremental refresh. */
export const REORG_WINDOW = 64;

const RUN_EVENTS = JEBI_ROUTER_ABI.filter((x) => x.type === 'event' && ['CallRouted', 'Paid', 'TokenCallRouted'].includes(x.name));
const ERC20_META = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)']);
const SHARE_ABI = parseAbi(['function creatorShareBps() view returns (uint16)']);
const FALLBACK_CREATOR_SHARE_BPS = 7000;

/** Where to start scanning: the manifest's block for the manifest router, else JEBI_STATS_FROM_BLOCK. */
export function scanStart(address: string | undefined, env: Record<string, string | undefined> = process.env): number | null {
  if (!address) return null;
  if (address.toLowerCase() === JEBI_DEPLOYMENTS.router.toLowerCase()) return ROUTER_DEPLOY_BLOCK;
  const raw = env.JEBI_STATS_FROM_BLOCK?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export interface RouterScan {
  runs: RouterRun[];
  /** Last block read (inclusive); null before the first successful scan. */
  scannedTo: number | null;
  /** Unix ms of the last successful scan. */
  at: number | null;
}

/** Reads logs for [from, to] in chunks, halving a chunk that the RPC refuses. */
export async function getLogsChunked(
  client: Pick<PublicClient, 'getLogs'>, address: `0x${string}`, from: number, to: number, chunk = CHUNK,
): Promise<RawLog[]> {
  const out: RawLog[] = [];
  const read = async (a: number, b: number, size: number): Promise<void> => {
    try {
      const logs = await client.getLogs({ address, events: RUN_EVENTS, fromBlock: BigInt(a), toBlock: BigInt(b) } as Parameters<PublicClient['getLogs']>[0]);
      out.push(...(logs as unknown as RawLog[]));
    } catch (e) {
      if (size <= MIN_CHUNK) throw e;
      const mid = a + Math.floor((b - a) / 2);
      await read(a, mid, Math.ceil(size / 2));
      await read(mid + 1, b, Math.ceil(size / 2));
    }
  };
  const ranges: Array<[number, number]> = [];
  for (let a = from; a <= to; a += chunk) ranges.push([a, Math.min(to, a + chunk - 1)]);
  // A few in parallel: a cold start over a week of 1 s blocks is ~60 requests.
  for (let i = 0; i < ranges.length; i += 4) await Promise.all(ranges.slice(i, i + 4).map(([a, b]) => read(a, b, chunk)));
  return out;
}

/**
 * One incremental scan: from the deployment block the first time, then from `scannedTo` minus the
 * reorg window. Block timestamps come from the logs (GIWA's RPC returns blockTimestamp) or, failing
 * that, from one header read per block.
 */
export async function scanRouter(
  client: Pick<PublicClient, 'getLogs' | 'getBlockNumber' | 'getBlock'>, address: `0x${string}`, start: number, prev: RouterScan, now = Date.now(),
): Promise<RouterScan> {
  const latest = Number(await client.getBlockNumber());
  const from = prev.scannedTo === null ? start : Math.max(start, prev.scannedTo - REORG_WINDOW + 1);
  if (latest < from) return { ...prev, at: now };
  const logs = await getLogsChunked(client, address, from, latest);
  const missing = [...new Set(logs.filter((l) => l.blockTimestamp == null && l.blockNumber !== null).map((l) => Number(l.blockNumber)))];
  const ts = new Map<number, number>();
  for (const n of missing) ts.set(n, Number((await client.getBlock({ blockNumber: BigInt(n) })).timestamp) * 1000);
  const fresh = logs.map((l) => decodeRouterLog(l, (n) => ts.get(n))).filter((r): r is RouterRun => !!r);
  const kept = prev.runs.filter((r) => r.blockNumber < from);
  const runs = [...kept, ...fresh].sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
  return { runs, scannedTo: latest, at: now };
}

export interface Snapshot {
  agg: Aggregate;
  routerRuns: RouterRun[];
  cards: StatsCard[];
  assetMeta: (asset: string) => AssetMeta;
  creatorShareBps: number;
  /** Unix ms the snapshot was built. */
  builtAt: number;
  router: {
    address: `0x${string}` | null;
    fromBlock: number | null;
    scannedTo: number | null;
    /** Unix ms of the last successful chain read. */
    readAt: number | null;
    /** True when the last refresh could not reach the RPC and older events are served. */
    stale: boolean;
    /** Why router figures are missing or old: 'off' (no JEBI_ROUTER), 'unscannable', 'rpc'. */
    problem: 'off' | 'unscannable' | 'rpc' | null;
  };
}

interface State {
  scan: RouterScan;
  meta: Map<string, AssetMeta>;
  share: { at: number; bps: number } | null;
  snapshot: Snapshot | null;
  inflight: Promise<Snapshot> | null;
}

const g = globalThis as unknown as { jebiStats?: State };
const state: State = g.jebiStats ?? (g.jebiStats = {
  scan: { runs: [], scannedTo: null, at: null },
  meta: seedAssetMeta(SEED_BLOCKS, KNOWN_TOKEN_SYMBOLS),
  share: null,
  snapshot: null,
  inflight: null,
});

async function loadCards(): Promise<StatsCard[]> {
  const rows = await prisma.blink.findMany({
    select: { shortId: true, template: true, creator: true, title: true, description: true, icon: true, params: true, createdAt: true, deletedAt: true },
  });
  return rows.map((r) => ({
    shortId: r.shortId, title: r.title, creator: r.creator.toLowerCase(), createdAt: r.createdAt.getTime(), cardId: cardIdOfShortId(r.shortId),
    ...(r.icon ? { icon: r.icon } : {}),
    ...(r.deletedAt ? { deleted: true } : {}),
    stages: safeStageSummaries(r, { router }).map((s) => ({ blockId: s.blockId, chainId: s.chainId })),
  }));
}

async function loadLedger(): Promise<LedgerRun[]> {
  const [claims, events] = await Promise.all([
    prisma.pointClaim.findMany({ select: { txHash: true, shortId: true, executor: true, chainId: true, createdAt: true } }),
    prisma.pointEvent.findMany({ where: { txHash: { not: null }, stage: { not: null } }, select: { txHash: true, stage: true } }),
  ]);
  const stageOf = new Map(events.map((e) => [e.txHash!.toLowerCase(), e.stage!]));
  return claims.map((c) => ({
    txHash: c.txHash.toLowerCase(), shortId: c.shortId, executor: c.executor.toLowerCase(), chainId: c.chainId,
    at: c.createdAt.getTime(), stage: stageOf.get(c.txHash.toLowerCase()) ?? null,
  }));
}

/** Symbol and decimals of a token: the seed's table, else read once on chain (cached for good). */
async function ensureMeta(client: PublicClient, assets: Iterable<string>): Promise<void> {
  for (const a of new Set(assets)) {
    if (state.meta.has(a)) continue;
    try {
      const [symbol, decimals] = await Promise.all([
        client.readContract({ address: a as `0x${string}`, abi: ERC20_META, functionName: 'symbol' }),
        client.readContract({ address: a as `0x${string}`, abi: ERC20_META, functionName: 'decimals' }),
      ]);
      state.meta.set(a, { symbol: String(symbol).slice(0, 16), decimals: Number(decimals) });
    } catch {
      /* unknown token: shown as raw units under "tokens" until a read succeeds */
    }
  }
}

async function creatorShareBps(client: PublicClient): Promise<number> {
  if (!router) return FALLBACK_CREATOR_SHARE_BPS;
  if (state.share && Date.now() - state.share.at < 10 * 60_000) return state.share.bps;
  let bps = state.share?.bps ?? FALLBACK_CREATOR_SHARE_BPS;
  try {
    bps = Number(await client.readContract({ address: router.address, abi: SHARE_ABI, functionName: 'creatorShareBps' }));
  } catch { /* keep the last value */ }
  state.share = { at: Date.now(), bps };
  return bps;
}

const metaOf = (asset: string): AssetMeta => state.meta.get(asset) ?? { symbol: 'tokens', decimals: 0 };

async function build(): Promise<Snapshot> {
  const client = giwaClient as PublicClient;
  const address = router?.address ?? null;
  const start = scanStart(address ?? undefined);
  let problem: Snapshot['router']['problem'] = !address ? 'off' : start === null ? 'unscannable' : null;
  let stale = false;
  if (address && start !== null) {
    try {
      state.scan = await scanRouter(client, address, start, state.scan);
    } catch (e) {
      stale = state.scan.at !== null;
      problem = 'rpc';
      logEvent('stats_scan_failed', { message: (e as Error).message?.slice(0, 200) }, 'error');
    }
  }
  const [cards, ledger, share] = await Promise.all([loadCards(), loadLedger(), creatorShareBps(client)]);
  const routerRuns = address && start !== null ? state.scan.runs : [];
  await ensureMeta(client, routerRuns.map((r) => r.asset));
  const now = Date.now();
  const agg = aggregate({
    blocks: blockRegistry.blocks, routerRuns, ledgerRuns: ledger, cards, now, assetMeta: metaOf, creatorShareBps: share, routerChainId: CHAIN_ID,
  });
  return {
    agg, routerRuns, cards, assetMeta: metaOf, creatorShareBps: share, builtAt: now,
    router: { address, fromBlock: start, scannedTo: state.scan.scannedTo, readAt: state.scan.at, stale, problem },
  };
}

/** The current snapshot, rebuilt at most every TTL_MS (one refresh at a time). */
export async function statsSnapshot(): Promise<Snapshot> {
  const s = state.snapshot;
  if (s && Date.now() - s.builtAt < TTL_MS) return s;
  state.inflight ??= build()
    .then((snap) => { state.snapshot = snap; return snap; })
    .catch((e) => {
      // The database failed: serve the previous snapshot rather than nothing.
      if (state.snapshot) { logEvent('stats_build_failed', { message: (e as Error).message?.slice(0, 200) }, 'error'); return state.snapshot; }
      throw e;
    })
    .finally(() => { state.inflight = null; });
  return state.inflight;
}

/**
 * The snapshot for a caller that cannot wait for a cold one (a page render, a list): the current
 * one when it is ready within `waitMs`, else the previous one however old, else null (none built
 * yet, or the build failed). The rebuild keeps running for the next caller.
 */
export async function statsSnapshotWithin(waitMs: number): Promise<Snapshot | null> {
  const fresh = statsSnapshot().catch(() => null);
  const first = await Promise.race([fresh, new Promise<undefined>((r) => setTimeout(() => r(undefined), waitMs))]);
  return first === undefined ? state.snapshot : first;
}

/** The `source` block every stats response carries: what was read, from where, and when. */
export function sourceOf(s: Snapshot) {
  return {
    asOf: new Date(s.router.readAt ?? s.builtAt).toISOString(),
    builtAt: new Date(s.builtAt).toISOString(),
    chainId: CHAIN_ID,
    router: s.router.address,
    fromBlock: s.router.fromBlock,
    scannedTo: s.router.scannedTo,
    stale: s.router.stale,
    problem: s.router.problem,
  };
}
