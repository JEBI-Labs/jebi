/**
 * The live list of Ammora curves the two Ammora buy blocks offer (`ammora.curve.buy`,
 * `ammora.swap.buy`, ParamSpec.optionsFrom = AMMORA_LIVE_CURVES). See docs/registry.md.
 *
 * Every refresh:
 *  1. scans the Ammora factory's LaunchCreated logs from the stored cursor to the head, in chunks
 *     of at most 9000 blocks (the RPC refuses ranges above 10k), a few in parallel, with retries.
 *     The cursor only moves past chunks that were read (and whose curves were saved), in order.
 *     Under throttling the scan slows down instead of giving up: fewer requests in flight after a
 *     failure, a pause, then on from the cursor (see scan());
 *     Until the scan has reached the head once (the backfill), steps 2–6 are skipped: no snapshot
 *     is saved or loaded and the static seed options stay in charge (see refreshAmmoraCatalog);
 *  2. keeps the curves quoted in WETH (the others never count), saved in AmmoraCurve;
 *  3. reads status, quoteReserve and migrationQuoteThreshold of every curve that has not left
 *     trading (status 2 or 3 is final: those are not polled again), batched through Multicall3;
 *  4. ranks the trading curves by their 7-day net buy (quoteReserve now minus quoteReserve
 *     WINDOW blocks ago, an archive call; 0 for a curve made inside the window), keeping those
 *     under the progress cap and over the minimum net buy, top N;
 *  5. reads the offered curves' token name and symbol (once, then cached in the database) and
 *     whether JebiRouter allows their swap call (`routed`: otherwise built direct, no commission);
 *  6. saves the snapshot, then loads it into the live catalog: the offered curves are offered,
 *     every other WETH curve the factory made is still accepted (old cards keep working) without
 *     being listed anywhere.
 *
 * Pure logic and the refresh itself take their chain and database as arguments (CatalogChain,
 * CatalogStore), so they are tested without a network; lib/ammora-catalog-runtime.ts wires viem,
 * Prisma and the timer.
 */
import { getAddress, parseAbi, parseEther, formatEther, type Abi } from 'viem';
import { AMMORA_LIVE_CURVES, PARTNER_ADDRESSES, setLiveOptions, type LiveOption } from '@jebi/core';

// ---------------------------------------------------------------------------
// Constants and settings
// ---------------------------------------------------------------------------

/** Ammora's launch factory on GIWA Sepolia (every curve is made by it). */
export const AMMORA_FACTORY = '0x35353a2Dab7426EcCAe6f5FB267702a542ab68fA' as const;
/** The block the factory was deployed at: the first scan starts here. */
export const AMMORA_FACTORY_START_BLOCK = 36228313n;
export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;
/** The RPC refuses eth_getLogs ranges above 10,000 blocks. */
export const MAX_SCAN_CHUNK = 9000;

export const LAUNCH_CREATED_EVENT = parseAbi([
  'event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)',
])[0];
export const CURVE_READ_ABI = parseAbi([
  'function status() view returns (uint8)',
  'function quoteReserve() view returns (uint256)',
  'function migrationQuoteThreshold() view returns (uint256)',
  'function quoteToken() view returns (address)',
]);
export const TOKEN_META_ABI = parseAbi(['function name() view returns (string)', 'function symbol() view returns (string)']);
export const ROUTER_ALLOWED_ABI = parseAbi(['function allowedCall(address target, bytes4 selector) view returns (bool)']);

/** ALCSegmentedPoolV4.status(): 1 trading; 2 ready to migrate and 3 migrated are final. */
export const CURVE_TRADING = 1;
const FINAL_STATUSES = new Set([2, 3]);
export const isPolled = (status: number) => !FINAL_STATUSES.has(status);

export const KV_CURSOR = 'ammora.cursor';
export const KV_SNAPSHOT = 'ammora.snapshot';

export interface CatalogSettings {
  /** Minutes between refreshes; 0 turns the live catalog off (the static seed list alone). */
  refreshMinutes: number;
  /** How many curves are offered. */
  topN: number;
  /** Minimum 7-day net buy in wei of WETH. */
  minNetBuyWei: bigint;
  /** Progress cap in basis points of the migration threshold (offered only below it). */
  maxProgressBps: number;
  /** The net-buy window in blocks (~1 s blocks: 604800 = 7 days). */
  windowBlocks: number;
  /** eth_getLogs range per request (≤ MAX_SCAN_CHUNK). */
  chunkBlocks: number;
  /** Requests in flight at once (log chunks and multicall batches). */
  parallel: number;
  /** Calls per Multicall3 request. */
  multicallBatch: number;
  /** Attempts per request before a chunk or batch counts as failed. */
  attempts: number;
  /** Attempts per eth_getLogs chunk (the call an RPC throttles first), with backoff and jitter. */
  scanAttempts: number;
}

export const DEFAULT_SETTINGS: CatalogSettings = {
  refreshMinutes: 15,
  topN: 20,
  minNetBuyWei: parseEther('0.01'),
  maxProgressBps: 9000,
  windowBlocks: 604_800,
  chunkBlocks: MAX_SCAN_CHUNK,
  parallel: 4,
  multicallBatch: 300,
  attempts: 3,
  scanAttempts: 5,
};

/**
 * Settings from the environment; a malformed value keeps its default and is reported in
 * `problems` (never thrown). AMMORA_REFRESH_MINUTES, AMMORA_TOP_N, AMMORA_MIN_NET_BUY_WETH (a
 * decimal), AMMORA_MAX_PROGRESS_PERCENT, AMMORA_WINDOW_BLOCKS, AMMORA_SCAN_CHUNK_BLOCKS,
 * AMMORA_SCAN_PARALLEL.
 */
export function catalogSettings(env: Record<string, string | undefined>): { settings: CatalogSettings; problems: string[] } {
  const s = { ...DEFAULT_SETTINGS };
  const problems: string[] = [];
  const int = (name: string, min: number, max: number): number | undefined => {
    const raw = env[name]?.trim();
    if (!raw) return undefined;
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n < min || n > max) { problems.push(`${name} must be a whole number ${min}–${max}`); return undefined; }
    return n;
  };
  s.refreshMinutes = int('AMMORA_REFRESH_MINUTES', 0, 24 * 60) ?? s.refreshMinutes;
  s.topN = int('AMMORA_TOP_N', 1, 200) ?? s.topN;
  s.maxProgressBps = (int('AMMORA_MAX_PROGRESS_PERCENT', 1, 100) ?? s.maxProgressBps / 100) * 100;
  s.windowBlocks = int('AMMORA_WINDOW_BLOCKS', 1, 10_000_000) ?? s.windowBlocks;
  s.chunkBlocks = int('AMMORA_SCAN_CHUNK_BLOCKS', 1, MAX_SCAN_CHUNK) ?? s.chunkBlocks;
  s.parallel = int('AMMORA_SCAN_PARALLEL', 1, 16) ?? s.parallel;
  const min = env.AMMORA_MIN_NET_BUY_WETH?.trim();
  if (min) {
    if (/^\d+(\.\d{1,18})?$/.test(min)) s.minNetBuyWei = parseEther(min);
    else problems.push('AMMORA_MIN_NET_BUY_WETH must be a decimal amount of WETH');
  }
  return { settings: s, problems };
}

// ---------------------------------------------------------------------------
// Scanning: chunks and the cursor
// ---------------------------------------------------------------------------

export interface BlockRange { from: bigint; to: bigint }

/** [from, to] split into consecutive ranges of at most `size` blocks. */
export function chunkRanges(from: bigint, to: bigint, size: number): BlockRange[] {
  if (size < 1) throw new Error('chunk size must be positive');
  const out: BlockRange[] = [];
  for (let a = from; a <= to; a += BigInt(size)) {
    const b = a + BigInt(size) - 1n;
    out.push({ from: a, to: b < to ? b : to });
  }
  return out;
}

/** The first block a scan reads: after the cursor, or the factory's deployment block. */
export function scanStart(cursor: bigint | null): bigint {
  return cursor === null || cursor < AMMORA_FACTORY_START_BLOCK ? AMMORA_FACTORY_START_BLOCK : cursor + 1n;
}

/**
 * The cursor after a wave of chunks (in block order): the end of the last chunk of the unbroken
 * run of successes from the start. A failed chunk stops it there, even if later ones succeeded.
 */
export function advanceCursor(cursor: bigint | null, chunks: readonly (BlockRange & { ok: boolean })[]): bigint | null {
  let c = cursor;
  for (const ch of chunks) {
    if (!ch.ok) break;
    c = ch.to;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

export interface CurveRow {
  curve: string; // lowercase
  token: string; // lowercase
  name: string;
  symbol: string;
  createdBlock: number;
  status: number;
  routed: boolean;
}

/** One curve as read at the head. */
export interface CurveReading { status: number; quoteReserve: bigint; threshold: bigint }

export interface RankedCurve {
  curve: string;
  token: string;
  createdBlock: number;
  quoteReserve: bigint;
  threshold: bigint;
  /** quoteReserve / threshold, in basis points. */
  progressBps: number;
  /** quoteReserve now minus quoteReserve at the window's start. */
  netBuy: bigint;
}

export interface RankCounts {
  /** Curves read this refresh (not yet final). */
  read: number;
  trading: number;
  underProgressCap: number;
  /** Trading, under the cap, but the reserve at the window's start could not be read. */
  unknownStart: number;
  overMinNetBuy: number;
  offered: number;
}

export const progressBps = (reserve: bigint, threshold: bigint): number =>
  threshold > 0n ? Number((reserve * 10_000n) / threshold) : Number.MAX_SAFE_INTEGER;

/** The block the net-buy window starts at. */
export const windowStart = (head: bigint, s: Pick<CatalogSettings, 'windowBlocks'>): bigint =>
  head > BigInt(s.windowBlocks) ? head - BigInt(s.windowBlocks) : 0n;

/**
 * Whether the reserve at the window's start must be read (an archive call): only for a trading
 * curve under the cap whose reserve already exceeds the minimum (the net buy cannot be larger
 * than the reserve), and only if it existed then (else the earlier reserve is 0).
 */
export function needsStartReserve(row: Pick<CurveRow, 'createdBlock'>, r: CurveReading, start: bigint, s: CatalogSettings): boolean {
  return r.status === CURVE_TRADING && progressBps(r.quoteReserve, r.threshold) < s.maxProgressBps
    && r.quoteReserve >= s.minNetBuyWei && BigInt(row.createdBlock) <= start;
}

/**
 * The offered curves: trading, progress under the cap, 7-day net buy at least the minimum,
 * ranked by net buy (then newest first), top N. `startReserve`: the reserve at the window's start,
 * 0n for a curve made inside the window, undefined when it could not be read (not offered).
 */
export function rankCurves(
  items: readonly { row: CurveRow; reading: CurveReading; startReserve: bigint | undefined }[],
  s: CatalogSettings,
): { offered: RankedCurve[]; counts: RankCounts } {
  const counts: RankCounts = { read: items.length, trading: 0, underProgressCap: 0, unknownStart: 0, overMinNetBuy: 0, offered: 0 };
  const passing: RankedCurve[] = [];
  for (const { row, reading, startReserve } of items) {
    if (reading.status !== CURVE_TRADING) continue;
    counts.trading++;
    const progress = progressBps(reading.quoteReserve, reading.threshold);
    if (progress >= s.maxProgressBps) continue;
    counts.underProgressCap++;
    if (startReserve === undefined) { counts.unknownStart++; continue; }
    const netBuy = reading.quoteReserve - startReserve;
    if (netBuy < s.minNetBuyWei) continue;
    counts.overMinNetBuy++;
    passing.push({
      curve: row.curve, token: row.token, createdBlock: row.createdBlock,
      quoteReserve: reading.quoteReserve, threshold: reading.threshold, progressBps: progress, netBuy,
    });
  }
  passing.sort((a, b) => (a.netBuy === b.netBuy ? b.createdBlock - a.createdBlock || a.curve.localeCompare(b.curve) : a.netBuy > b.netBuy ? -1 : 1));
  const offered = passing.slice(0, s.topN);
  counts.offered = offered.length;
  return { offered, counts };
}

/**
 * A picker label from on-chain token metadata, which anyone launching a token controls: control
 * and bidi characters dropped, lengths capped; "Name (SYMBOL)", or a short address without either.
 */
export function curveLabel(name: string, symbol: string, curve: string): string {
  const clean = (v: string, max: number) => v.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  const n = clean(name, 40);
  const sym = clean(symbol, 16);
  if (n && sym) return `${n} (${sym})`;
  if (n || sym) return n || sym;
  return `Token ${curve.slice(0, 6)}…${curve.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// Snapshot and the live catalog
// ---------------------------------------------------------------------------

/** One offered curve as saved and served (GET /api/ammora/curves). Amounts in wei, as strings. */
export interface OfferedCurve {
  curve: `0x${string}`; // checksummed
  token: `0x${string}`;
  /** The block of its LaunchCreated log (lets anyone check it came from the factory). */
  createdBlock: number;
  name: string;
  symbol: string;
  label: string;
  /** quoteReserve / migration threshold, percent with two decimals. */
  progress: number;
  netBuy7d: string;
  quoteReserve: string;
  routed: boolean;
}

export interface CatalogSnapshot {
  refreshedAt: string; // ISO
  head: string;
  /**
   * Always true: a snapshot is only saved once the scan has reached the head (the backfill is
   * done). Snapshots saved without it (older versions saved one after an incomplete backfill)
   * are not loaded, and do not count as a finished backfill.
   */
  backfilled: true;
  offered: OfferedCurve[];
  counts: RankCounts & { known: number };
}

/** Loads a snapshot into the live catalog: offered first, every other known curve accepted. */
export function publishCatalog(snapshot: Pick<CatalogSnapshot, 'offered'>, known: readonly Pick<CurveRow, 'curve' | 'routed'>[]): number {
  const offered = new Set(snapshot.offered.map((o) => o.curve.toLowerCase()));
  const options: LiveOption[] = [
    ...snapshot.offered.map((o) => ({ value: o.curve, label: o.label, routed: o.routed })),
    ...known.filter((k) => !offered.has(k.curve.toLowerCase())).map((k) => ({ value: k.curve, label: '', retired: true, routed: k.routed })),
  ];
  setLiveOptions(AMMORA_LIVE_CURVES, options);
  return options.length;
}

/** A snapshot read back from the database, or null when it is not one. */
export function parseSnapshot(raw: string | null | undefined): CatalogSnapshot | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as CatalogSnapshot;
    if (!s || typeof s.refreshedAt !== 'string' || !Array.isArray(s.offered) || s.backfilled !== true) return null;
    const ok = s.offered.every((o) => o && typeof o.curve === 'string' && /^0x[0-9a-fA-F]{40}$/.test(o.curve) && typeof o.label === 'string');
    return ok ? s : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The refresh (chain and database injected)
// ---------------------------------------------------------------------------

export interface Launch { token: string; curve: string; block: bigint }

export interface ReadCall { address: `0x${string}`; abi: Abi; functionName: string; args?: readonly unknown[] }

/** What the refresh needs from the chain. */
export interface CatalogChain {
  head(): Promise<bigint>;
  /** The factory's LaunchCreated logs in [from, to] (one eth_getLogs; throws on failure). */
  launches(from: bigint, to: bigint): Promise<Launch[]>;
  /**
   * One Multicall3 request at `blockNumber`: each call's result, or undefined for a call that
   * reverted. Throws when the request itself fails.
   */
  read(calls: readonly ReadCall[], blockNumber: bigint): Promise<unknown[]>;
}

/** What the refresh needs from the database. */
export interface CatalogStore {
  cursor(): Promise<bigint | null>;
  /** Saves new curves and the cursor together (one transaction); known curves are left as they are. */
  saveDiscovered(curves: readonly Omit<CurveRow, 'name' | 'symbol' | 'routed'>[], cursor: bigint): Promise<void>;
  curves(): Promise<CurveRow[]>;
  updateCurves(changes: readonly { curve: string; status?: number; name?: string; symbol?: string; routed?: boolean }[]): Promise<void>;
  saveSnapshot(s: CatalogSnapshot): Promise<void>;
  snapshot(): Promise<CatalogSnapshot | null>;
}

export interface RefreshDeps {
  chain: CatalogChain;
  store: CatalogStore;
  settings: CatalogSettings;
  /** JebiRouter and the Ammora swap selector, for `routed`. */
  router: { address: `0x${string}`; selector: `0x${string}` };
  /** Pause before a retry (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  log?: (event: string, fields: Record<string, string | number | boolean | null>) => void;
}

export interface RefreshResult {
  /** null while the backfill has not reached the head yet: nothing ranked, saved or loaded. */
  snapshot: CatalogSnapshot | null;
  scan: { from: string; to: string; chunks: number; failedChunks: number; launches: number; weth: number; complete: boolean; cursor: string | null; lastError?: string };
  known: number;
  ms: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A pause of `ms` with jitter (50–100%), so parallel retries do not hit the RPC together. */
const jitter = (ms: number) => Math.round(ms * (0.5 + Math.random() / 2));

async function withRetry<T>(attempts: number, sleep: (ms: number) => Promise<void>, fn: () => Promise<T>, baseMs = 400, capMs = 8000): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try { return await fn(); } catch (e) { last = e; if (i + 1 < attempts) await sleep(jitter(Math.min(capMs, baseMs * 2 ** i))); }
  }
  throw last;
}

/** Runs `fn` over `items` with at most `limit` in flight; results in input order. */
export async function pool<T, R>(items: readonly T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Many calls through Multicall3, batched, in parallel, retried; a batch that keeps failing throws. */
async function readMany(deps: RefreshDeps, calls: readonly ReadCall[], blockNumber: bigint): Promise<unknown[]> {
  const { settings: s } = deps;
  const sleep = deps.sleep ?? defaultSleep;
  const batches: ReadCall[][] = [];
  for (let i = 0; i < calls.length; i += s.multicallBatch) batches.push(calls.slice(i, i + s.multicallBatch));
  const results = await pool(batches, s.parallel, (b) => withRetry(s.attempts, sleep, () => deps.chain.read(b, blockNumber)));
  return results.flat();
}

/** Chunks per wave: the cursor and the new curves are saved after each wave. */
const WAVE_CHUNKS = 40;
/** Waves in a row that move the cursor nowhere before a refresh gives up (the RPC is down). */
export const MAX_STALLED_WAVES = 4;
/** Pause after a wave with a failure: doubled per stalled wave, at most SCAN_PAUSE_MAX_MS. */
const SCAN_PAUSE_MS = 2000;
const SCAN_PAUSE_MAX_MS = 30_000;
/** A refresh stops scanning after this long; the next one (scheduled soon) resumes. */
const SCAN_BUDGET_MS = 5 * 60_000;

/**
 * Reads the logs from the cursor to the head in waves of chunks. Under throttling it slows down
 * rather than giving up: a failed chunk (after scanAttempts with backoff) ends its wave early (no
 * new chunks are started), halves the requests in flight (down to 1; each fully read wave adds one
 * back, up to `parallel`), and after a pause the scan goes on from the cursor. Chunks read after
 * a failed one are kept in memory, so they are not read again in this refresh; chunks before the
 * cursor are never read again. It stops, incomplete, after MAX_STALLED_WAVES waves in a row
 * without progress or SCAN_BUDGET_MS.
 */
async function scan(deps: RefreshDeps, head: bigint): Promise<RefreshResult['scan']> {
  const { settings: s, store } = deps;
  const sleep = deps.sleep ?? defaultSleep;
  const t0 = Date.now();
  let cursor = await store.cursor();
  const from = scanStart(cursor);
  const ranges = from <= head ? chunkRanges(from, head, s.chunkBlocks) : [];
  const out: RefreshResult['scan'] = { from: from.toString(), to: head.toString(), chunks: ranges.length, failedChunks: 0, launches: 0, weth: 0, complete: true, cursor: cursor?.toString() ?? null };
  const weth = PARTNER_ADDRESSES.weth.toLowerCase();
  const fetched = new Map<number, Launch[]>(); // read, not saved yet (after a failed chunk)
  let parallel = s.parallel;
  let stalled = 0;
  let done = 0; // ranges[0..done) are behind the cursor
  while (done < ranges.length) {
    const base = done;
    const wave = ranges.slice(base, base + WAVE_CHUNKS);
    let failed = false;
    // undefined: not started (the wave ended early); null: failed.
    const got: (Launch[] | null | undefined)[] = await pool(wave, parallel, async (r, i) => {
      const cached = fetched.get(base + i);
      if (cached) return cached;
      if (failed) return undefined;
      try {
        const logs = await withRetry(s.scanAttempts, sleep, () => deps.chain.launches(r.from, r.to), 500, 8000);
        fetched.set(base + i, logs);
        return logs;
      } catch (e) {
        failed = true;
        // Why the RPC refused (rate limit, timeout, ...): logged with the scan, first line only.
        out.lastError = String((e as Error)?.message ?? e).split('\n')[0].slice(0, 200);
        return null;
      }
    });
    out.failedChunks += got.filter((g) => g === null).length;
    // The chunks before the first one not read; their curves are classified by quote token.
    const firstMissing = got.findIndex((g) => !Array.isArray(g));
    const okCount = firstMissing < 0 ? wave.length : firstMissing;
    const launches = got.slice(0, okCount).flat() as Launch[];
    let quotes: unknown[] = [];
    if (launches.length) {
      try {
        quotes = await readMany(deps, launches.map((l) => ({ address: l.curve as `0x${string}`, abi: CURVE_READ_ABI, functionName: 'quoteToken' })), head);
      } catch {
        quotes = launches.map(() => undefined);
      }
    }
    // A curve whose quote token could not be read stops the cursor before its chunk.
    let stopAt = okCount;
    launches.forEach((l, i) => {
      if (typeof quotes[i] !== 'string') {
        const idx = wave.findIndex((r) => l.block >= r.from && l.block <= r.to);
        if (idx >= 0 && idx < stopAt) stopAt = idx;
      }
    });
    const next = advanceCursor(cursor, wave.map((r, i) => ({ ...r, ok: i < stopAt })));
    const saved = launches.map((l, i) => ({ l, quote: quotes[i] })).filter(({ l }) => next !== null && l.block <= next);
    out.launches += saved.length;
    const keep = saved
      .filter(({ quote }) => String(quote).toLowerCase() === weth)
      .map(({ l }) => ({ curve: l.curve.toLowerCase(), token: l.token.toLowerCase(), createdBlock: Number(l.block), status: CURVE_TRADING }));
    out.weth += keep.length;
    if (next !== null && next !== cursor) {
      await store.saveDiscovered(keep, next);
      cursor = next;
    }
    for (let i = base; i < base + stopAt; i++) fetched.delete(i);
    done = base + stopAt;
    if (stopAt === wave.length) {
      parallel = Math.min(s.parallel, parallel + 1);
      stalled = 0;
      continue;
    }
    // Something failed: slow down, pause, then go on from the cursor (a bounded number of times).
    parallel = Math.max(1, Math.floor(parallel / 2));
    stalled = stopAt > 0 ? 0 : stalled + 1;
    if (stalled >= MAX_STALLED_WAVES || Date.now() - t0 > SCAN_BUDGET_MS) { out.complete = false; break; }
    await sleep(jitter(Math.min(SCAN_PAUSE_MAX_MS, SCAN_PAUSE_MS * 2 ** stalled)));
  }
  out.cursor = cursor?.toString() ?? null;
  return out;
}

/**
 * One refresh: scan, read, rank, label, route, save. Throws when the chain cannot be read well
 * enough to rank (the caller then keeps the catalog it has); a scan that stopped at a failed
 * chunk does not throw (the next refresh resumes from the cursor).
 *
 * The backfill: until a scan has reached the head once, nothing is ranked, saved or loaded
 * (`snapshot: null`): a list ranked from part of the factory's curves would look finished but
 * miss most of them. Whether the backfill is done is recorded by the saved snapshot itself (only
 * saved after it, `backfilled: true`), so an incomplete snapshot an older version saved is not
 * loaded and does not count. After the backfill, a refresh whose (incremental) scan is incomplete
 * still ranks and publishes: every curve up to the cursor is known and read fresh, only those
 * launched after it are missing until the next refresh, which is better than a stale list.
 */
export async function refreshAmmoraCatalog(deps: RefreshDeps): Promise<RefreshResult> {
  const t0 = Date.now();
  const { settings: s, store, chain } = deps;
  const head = await withRetry(s.attempts, deps.sleep ?? defaultSleep, () => chain.head());
  const backfilled = (await store.snapshot()) !== null;
  const scanned = await scan(deps, head);
  if (!backfilled && !scanned.complete) {
    deps.log?.('ammora_catalog_backfill', {
      ms: Date.now() - t0, head: head.toString(), cursor: scanned.cursor, scanChunks: scanned.chunks,
      scanFailed: scanned.failedChunks, launches: scanned.launches, weth: scanned.weth, scanComplete: false, scanError: scanned.lastError ?? null,
    });
    return { snapshot: null, scan: scanned, known: 0, ms: Date.now() - t0 };
  }

  // Read every curve that has not left trading.
  const rows = await store.curves();
  const polled = rows.filter((r) => isPolled(r.status));
  const fns = ['status', 'quoteReserve', 'migrationQuoteThreshold'] as const;
  const raw = await readMany(deps, polled.flatMap((r) => fns.map((functionName) => ({ address: r.curve as `0x${string}`, abi: CURVE_READ_ABI, functionName }))), head);
  const readings = new Map<string, CurveReading>();
  polled.forEach((r, i) => {
    const [st, reserve, threshold] = raw.slice(i * 3, i * 3 + 3);
    if (typeof st !== 'number' || typeof reserve !== 'bigint' || typeof threshold !== 'bigint') return; // unreadable now: skipped
    readings.set(r.curve, { status: st, quoteReserve: reserve, threshold });
  });
  const statusChanges = polled.filter((r) => readings.has(r.curve) && readings.get(r.curve)!.status !== r.status)
    .map((r) => ({ curve: r.curve, status: readings.get(r.curve)!.status }));

  // The reserve at the window's start, only where it can matter.
  const start = windowStart(head, s);
  const needStart = polled.filter((r) => readings.has(r.curve) && needsStartReserve(r, readings.get(r.curve)!, start, s));
  const startRaw = needStart.length
    ? await readMany(deps, needStart.map((r) => ({ address: r.curve as `0x${string}`, abi: CURVE_READ_ABI, functionName: 'quoteReserve' })), start)
    : [];
  const startReserve = new Map(needStart.map((r, i) => [r.curve, typeof startRaw[i] === 'bigint' ? startRaw[i] as bigint : undefined]));
  const items = polled.filter((r) => readings.has(r.curve)).map((row) => ({
    row,
    reading: readings.get(row.curve)!,
    // Not read: made inside the window (earlier reserve 0), or it cannot pass the filters anyway
    // (not trading, over the cap, or a reserve below the minimum, so 0 changes nothing).
    startReserve: startReserve.has(row.curve) ? startReserve.get(row.curve) : 0n,
  }));
  const { offered, counts } = rankCurves(items, s);

  // Labels: only for offered curves that have none yet.
  const byCurve = new Map(rows.map((r) => [r.curve, r]));
  const unlabeled = offered.filter((o) => !byCurve.get(o.curve)?.symbol);
  const labelChanges: { curve: string; name: string; symbol: string }[] = [];
  if (unlabeled.length) {
    try {
      const meta = await readMany(deps, unlabeled.flatMap((o) => (['name', 'symbol'] as const).map((functionName) => ({ address: o.token as `0x${string}`, abi: TOKEN_META_ABI, functionName }))), head);
      unlabeled.forEach((o, i) => {
        const [name, symbol] = meta.slice(i * 2, i * 2 + 2);
        if (typeof symbol === 'string' && symbol.trim()) labelChanges.push({ curve: o.curve, name: typeof name === 'string' ? name : '', symbol });
      });
    } catch { /* labelled by address this time; read again next refresh */ }
  }
  const labels = new Map(labelChanges.map((l) => [l.curve, l]));

  // Routed: does JebiRouter allow the swap call on each offered curve?
  const routed = new Map<string, boolean>();
  if (offered.length) {
    try {
      const r = await readMany(deps, offered.map((o) => ({ address: deps.router.address, abi: ROUTER_ALLOWED_ABI, functionName: 'allowedCall', args: [o.curve, deps.router.selector] })), head);
      offered.forEach((o, i) => { if (typeof r[i] === 'boolean') routed.set(o.curve, r[i] as boolean); });
    } catch { /* keep what was last read */ }
  }
  const routedChanges = [...routed].filter(([c, v]) => byCurve.get(c)?.routed !== v).map(([curve, v]) => ({ curve, routed: v }));

  // Save, then load into the live catalog.
  const merged = new Map<string, { curve: string; status?: number; name?: string; symbol?: string; routed?: boolean }>();
  for (const c of [...statusChanges, ...labelChanges, ...routedChanges]) merged.set(c.curve, { ...merged.get(c.curve), ...c });
  if (merged.size) await store.updateCurves([...merged.values()]);

  const snapshot: CatalogSnapshot = {
    refreshedAt: (deps.now?.() ?? new Date()).toISOString(),
    head: head.toString(),
    backfilled: true,
    offered: offered.map((o) => {
      const row = byCurve.get(o.curve);
      const name = labels.get(o.curve)?.name ?? row?.name ?? '';
      const symbol = labels.get(o.curve)?.symbol ?? row?.symbol ?? '';
      return {
        curve: getAddress(o.curve), token: getAddress(o.token), createdBlock: o.createdBlock, name, symbol, label: curveLabel(name, symbol, o.curve),
        progress: o.progressBps / 100, netBuy7d: o.netBuy.toString(), quoteReserve: o.quoteReserve.toString(),
        routed: routed.get(o.curve) ?? row?.routed ?? false,
      };
    }),
    counts: { ...counts, known: rows.length },
  };
  await store.saveSnapshot(snapshot);
  const known = rows.map((r) => ({ curve: r.curve, routed: routed.get(r.curve) ?? r.routed }));
  publishCatalog(snapshot, known);
  deps.log?.('ammora_catalog_refreshed', {
    ms: Date.now() - t0, head: head.toString(), known: rows.length, read: counts.read, trading: counts.trading,
    underCap: counts.underProgressCap, overMin: counts.overMinNetBuy, unknownStart: counts.unknownStart, offered: counts.offered,
    scanChunks: scanned.chunks, scanFailed: scanned.failedChunks, scanComplete: scanned.complete, scanError: scanned.lastError ?? null,
    topNetBuy: snapshot.offered[0] ? formatEther(BigInt(snapshot.offered[0].netBuy7d)) : null,
  });
  return { snapshot, scan: scanned, known: rows.length, ms: Date.now() - t0 };
}

/**
 * Loads the saved snapshot into the live catalog (server start). Returns null when there is
 * nothing saved yet, or only a snapshot from before the backfill finished (see parseSnapshot):
 * the static seed options then stay in charge.
 */
export async function loadSavedCatalog(store: CatalogStore): Promise<CatalogSnapshot | null> {
  const snap = await store.snapshot();
  if (!snap) return null;
  const rows = await store.curves();
  publishCatalog(snap, rows);
  return snap;
}

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

/** The first quick retry after an incomplete scan. */
export const QUICK_REFRESH_MS = 30_000;

/**
 * The pause before the next refresh. A complete scan, or a refresh that failed outright: the
 * regular interval. An incomplete scan: soon, so a throttled backfill keeps going: QUICK_REFRESH_MS
 * when it moved the cursor, else doubled per refresh in a row without progress, up to the regular
 * interval (a dead RPC never makes a hot loop). `streak`: refreshes in a row without progress.
 */
export function nextRefreshDelay(
  intervalMs: number, scan: Pick<RefreshResult['scan'], 'complete' | 'from' | 'cursor'> | null, streak: number,
): { delayMs: number; streak: number } {
  if (!scan || scan.complete) return { delayMs: intervalMs, streak: 0 };
  const progressed = scan.cursor !== null && BigInt(scan.cursor) >= BigInt(scan.from);
  const next = progressed ? 0 : streak + 1;
  return { delayMs: Math.min(intervalMs, QUICK_REFRESH_MS * 2 ** next), streak: next };
}

// ---------------------------------------------------------------------------
// GET /api/ammora/curves
// ---------------------------------------------------------------------------

export interface CurvesBody {
  /** 'live': the factory catalog; 'static': no catalog yet, the seed list (AMMORA_CURVES). */
  source: 'live' | 'static';
  refreshedAt: string | null;
  head: string | null;
  /**
   * The last scan of the factory's logs (null before the first one in this process): `cursor` is
   * the last block read, `head` the block it scanned to. Lets one watch the backfill while the
   * source is still 'static'.
   */
  scan: { cursor: string | null; head: string; complete: boolean } | null;
  settings: { topN: number; minNetBuy7d: string; maxProgress: number; refreshMinutes: number };
  curves: Array<Omit<OfferedCurve, 'token' | 'createdBlock' | 'progress' | 'netBuy7d' | 'quoteReserve'> & {
    token: `0x${string}` | null; createdBlock: number | null; progress: number | null; netBuy7d: string | null; quoteReserve: string | null;
  }>;
}

/** The offered list as the API serves it: the live snapshot, or the static seed list without one. */
export function curvesBody(
  snapshot: CatalogSnapshot | null, s: CatalogSettings,
  fallback: readonly { value: string; label: string; retired?: boolean }[], staticRouted: readonly string[],
  scan: CurvesBody['scan'] = null,
): CurvesBody {
  const settings = { topN: s.topN, minNetBuy7d: s.minNetBuyWei.toString(), maxProgress: s.maxProgressBps / 100, refreshMinutes: s.refreshMinutes };
  if (snapshot) return { source: 'live', refreshedAt: snapshot.refreshedAt, head: snapshot.head, scan, settings, curves: snapshot.offered };
  const routed = new Set(staticRouted.map((a) => a.toLowerCase()));
  return {
    source: 'static', refreshedAt: null, head: null, scan, settings,
    curves: fallback.filter((c) => !c.retired).map((c) => {
      const m = /^(.*) \(([^()]+)\)$/.exec(c.label);
      return {
        curve: c.value as `0x${string}`, token: null, createdBlock: null, name: m?.[1] ?? c.label, symbol: m?.[2] ?? '', label: c.label,
        progress: null, netBuy7d: null, quoteReserve: null, routed: routed.has(c.value.toLowerCase()),
      };
    }),
  };
}
