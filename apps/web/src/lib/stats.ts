/**
 * Per-block performance figures (GET /api/stats*, the /registry dashboard, creator earnings).
 *
 * Pure functions only: decoding JebiRouter logs, mapping a run to the block it executed, and
 * aggregating runs into figures. The I/O (chunked getLogs, database reads, the TTL cache) lives in
 * lib/stats-source.ts, so everything here is unit-tested over fixed inputs (test/stats.test.ts).
 *
 * Two sources of runs, never counted twice:
 *  - JebiRouter events (CallRouted, Paid, TokenCallRouted) for blocks that go through the router.
 *    They carry the amount the app actually spent, the commission and the creator's cut.
 *  - The verified-runs ledger (PointClaim: one row per transaction verified for points) for blocks
 *    that do not go through the router (Dojang verify, the bridge, names, faucets…), and for the
 *    rare routed-block run sent directly (a sponsored mint). These have a run count, no amount.
 *    A ledger row whose transaction also emitted a router event is skipped: the event counts it.
 */
import { decodeEventLog, keccak256, stringToBytes } from 'viem';
import { JEBI_ROUTER_ABI, blockSelector, routerCallsFor, type BlockDef } from '@jebi/core';

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
export const DAY_MS = 86_400_000;
/** Days in the per-block trend (runs per UTC day). */
export const TREND_DAYS = 14;

/** One JebiRouter run event, decoded. Addresses lowercase; amounts in raw units. */
export interface RouterRun {
  kind: 'route' | 'pay' | 'token';
  txHash: `0x${string}`;
  logIndex: number;
  blockNumber: number;
  /** Unix milliseconds of the block. */
  at: number;
  sender: string;
  /** route/token: the contract called; pay: the recipient. */
  target: string;
  /** Card creator credited ('' when the event names address(0)). */
  creator: string;
  cardId: `0x${string}`;
  /** route/token: the selector called on target; pay: null. */
  selector: `0x${string}` | null;
  /** 'eth', or the lowercase token the commission was taken in (token routes). */
  asset: string;
  spent: bigint;
  fee: bigint;
  creatorCut: bigint;
  /** Token routes only: the ETH leg (zero for every current block). */
  ethSpent: bigint;
  ethFee: bigint;
}

/** One row of the verified-runs ledger (PointClaim), with the stage when the ledger knows it. */
export interface LedgerRun {
  txHash: string;
  shortId: string;
  executor: string;
  chainId: number;
  at: number;
  /** From the claim's PointEvent rows; null when no event was written (capped claim). */
  stage: number | null;
}

export interface StatsCard {
  shortId: string;
  title: string;
  creator: string;
  createdAt: number;
  /** keccak256(shortId), the cardId router events carry. */
  cardId: `0x${string}`;
  /** Block id per stage (null for a legacy stage outside the registry). */
  stages: { blockId: string | null; chainId: number }[];
  /** The card's picture URL as stored (Blink.icon); the dashboard's thumbnails. */
  icon?: string;
  /**
   * The creator deleted the card. Its runs still count toward block and site totals (they happened),
   * but it is no longer listed: not under its blocks, not on the creator's dashboard.
   */
  deleted?: boolean;
}

export interface AssetMeta { symbol: string; decimals: number }

export interface AssetAmount {
  /** 'eth' or a lowercase token address. */
  asset: string;
  symbol: string;
  decimals: number;
  /** Raw units the target actually received, as a decimal string. */
  spent: string;
  /** Commission charged on it. */
  commission: string;
  /** The card creators' part of the commission. */
  creatorShare: string;
}

export interface RunRef {
  txHash: string;
  chainId: number;
  /** ISO time. */
  at: string;
  wallet: string;
  shortId: string | null;
  source: 'router' | 'ledger';
  amount?: { asset: string; symbol: string; decimals: number; spent: string; commission: string };
}

export interface Trend { start: string; counts: number[] }

export interface BlockStats {
  id: string;
  /** How runs are measured: router events (with amounts), or the verified-runs ledger only. */
  measured: 'router' | 'ledger';
  runs: { total: number; last24h: number; last7d: number; router: number; ledger: number };
  wallets: number;
  amounts: AssetAmount[];
  cards: { count: number; top: { shortId: string; title: string; runs: number }[] };
  lastRun: { at: string; txHash: string; chainId: number } | null;
  trend: Trend;
}

export interface BlockDetail extends BlockStats {
  recent: RunRef[];
  allCards: { shortId: string; title: string; runs: number; createdAt: string }[];
}

export interface Totals {
  cardsPublished: number;
  creators: number;
  /** PointClaim rows: transactions verified for points (what the landing page called "verified runs"). */
  verifiedRuns: number;
  /** JebiRouter run events. */
  routerRuns: number;
  /** Every run counted on the dashboard: router events plus ledger rows without a router event. */
  runs: number;
  last24h: number;
  last7d: number;
  wallets: number;
  blocks: number;
  blocksWithRuns: number;
}

export interface Aggregate {
  totals: Totals;
  amounts: AssetAmount[];
  trend: Trend;
  blocks: BlockStats[];
  /** Per block: newest runs first (for the detail endpoint). */
  recent: Map<string, RunRef[]>;
  allCards: Map<string, BlockDetail['allCards']>;
  /** Router runs no registry block explains (a target/selector outside the seed). */
  unmapped: number;
  /**
   * Per card: every run counted in its `allCards` figures (so `cardActivity.get(id).length` equals
   * `cardRuns(agg).get(id)`), with its time and wallet. Cards without a run are absent.
   */
  cardActivity: Map<string, CardRun[]>;
}

/** One counted run of a card: Unix ms and the lowercase wallet that sent it. */
export interface CardRun { at: number; wallet: string }

export const cardIdOfShortId = (shortId: string): `0x${string}` => keccak256(stringToBytes(shortId));

// ---------------------------------------------------------------------------
// Decoding and the block ↔ event mapping
// ---------------------------------------------------------------------------

const lower = (a: string) => a.toLowerCase();
const creatorOf = (a: string) => (lower(a) === ZERO_ADDRESS ? '' : lower(a));

/** A raw log as viem returns it (topics + data, block metadata). */
export interface RawLog {
  topics: readonly `0x${string}`[] | [`0x${string}`, ...`0x${string}`[]] | [];
  data: `0x${string}`;
  transactionHash: `0x${string}` | null;
  logIndex: number | null;
  blockNumber: bigint | null;
  blockTimestamp?: bigint | number | `0x${string}` | null;
}

/**
 * Decodes one JebiRouter log into a RouterRun; null for any other event (CallAllowed, Withdrawn…).
 * `at` comes from the log's blockTimestamp when the RPC sends it, else from `timestampOf`.
 */
export function decodeRouterLog(log: RawLog, timestampOf?: (blockNumber: number) => number | undefined): RouterRun | null {
  if (!log.transactionHash || log.blockNumber === null || log.logIndex === null || !log.topics.length) return null;
  let ev: ReturnType<typeof decodeEventLog<typeof JEBI_ROUTER_ABI>>;
  try {
    ev = decodeEventLog({ abi: JEBI_ROUTER_ABI, topics: log.topics as [`0x${string}`, ...`0x${string}`[]], data: log.data });
  } catch {
    return null;
  }
  const blockNumber = Number(log.blockNumber);
  const ts = log.blockTimestamp;
  const at = ts !== undefined && ts !== null ? Number(BigInt(ts)) * 1000 : timestampOf?.(blockNumber);
  if (at === undefined || !Number.isFinite(at)) return null;
  const base = { txHash: lower(log.transactionHash) as `0x${string}`, logIndex: log.logIndex, blockNumber, at };
  if (ev.eventName === 'Paid') {
    const a = ev.args;
    return {
      ...base, kind: 'pay', sender: lower(a.sender), target: lower(a.recipient), creator: creatorOf(a.creator), cardId: a.cardId,
      selector: null, asset: 'eth', spent: a.forwarded, fee: a.fee, creatorCut: a.creatorCut, ethSpent: 0n, ethFee: 0n,
    };
  }
  if (ev.eventName === 'CallRouted') {
    const a = ev.args;
    return {
      ...base, kind: 'route', sender: lower(a.sender), target: lower(a.target), creator: creatorOf(a.creator), cardId: a.cardId,
      selector: lower(a.selector) as `0x${string}`, asset: 'eth', spent: a.spent, fee: a.fee, creatorCut: a.creatorCut, ethSpent: 0n, ethFee: 0n,
    };
  }
  if (ev.eventName === 'TokenCallRouted') {
    const a = ev.args;
    return {
      ...base, kind: 'token', sender: lower(a.sender), target: lower(a.target), creator: creatorOf(a.creator), cardId: a.cardId,
      selector: lower(a.selector) as `0x${string}`, asset: lower(a.tokenIn), spent: a.spent, fee: a.fee, creatorCut: a.creatorCut,
      ethSpent: a.ethSpent, ethFee: a.ethFee,
    };
  }
  return null;
}

export interface BlockIndex {
  /** `${target}:${selector}` (lowercase) → block ids that route that call. */
  calls: Map<string, string[]>;
  /** Blocks whose routed form is a plain ETH send through `pay`. */
  pay: string[];
  /** Blocks that can go through the router at all (measured with amounts). */
  routed: Set<string>;
}

/** The router-side identity of every seed block (from the same derivation the router allowlist uses). */
export function blockIndex(blocks: readonly BlockDef[]): BlockIndex {
  const calls = new Map<string, string[]>();
  for (const c of routerCallsFor(blocks)) calls.set(`${lower(c.target)}:${lower(c.selector)}`, [...c.blocks]);
  const pay = blocks.filter((b) => b.routable && !b.abi && !b.builtin).map((b) => b.id);
  const routed = new Set<string>([...pay, ...[...calls.values()].flat()]);
  // A routable block whose target the creator picks (no fixed allowlist entry) is still router-measured.
  for (const b of blocks) if (b.routable && b.abi && typeof b.target !== 'string' && blockSelector(b) !== '0x00000000') routed.add(b.id);
  return { calls, pay, routed };
}

/**
 * The block a router run executed: `pay` → the ETH-send block; `route` / `routeToken` → the block
 * whose (target, selector) it called. When several blocks share a call, the card's own stage
 * decides; null when no seed block matches.
 */
export function blockOfRun(run: Pick<RouterRun, 'kind' | 'target' | 'selector'>, index: BlockIndex, card?: StatsCard): string | null {
  const candidates = run.kind === 'pay' ? index.pay : index.calls.get(`${run.target}:${run.selector}`) ?? [];
  if (!candidates.length) return null;
  if (candidates.length > 1 && card) {
    const inCard = candidates.find((id) => card.stages.some((s) => s.blockId === id));
    if (inCard) return inCard;
  }
  return candidates[0];
}

/**
 * The block a ledger row ran: its recorded stage; else the card's only stage; else the only stage
 * on the claim's chain that is not router-measured (a routed stage's run is counted from its event).
 */
export function blockOfLedgerRun(run: LedgerRun, card: StatsCard | undefined, index: BlockIndex): string | null {
  if (!card || !card.stages.length) return null;
  if (run.stage !== null) return card.stages[run.stage]?.blockId ?? null;
  if (card.stages.length === 1) return card.stages[0].blockId;
  const onChain = card.stages.filter((s) => s.chainId === run.chainId && s.blockId && !index.routed.has(s.blockId));
  return onChain.length === 1 ? onChain[0].blockId : null;
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Runs per UTC day for the `days` days ending today, oldest first. */
export function trendOf(times: readonly number[], now: number, days = TREND_DAYS): Trend {
  const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  const start = today - (days - 1) * DAY_MS;
  const counts = new Array<number>(days).fill(0);
  for (const t of times) {
    if (t < start || t > now) continue;
    const i = Math.floor((t - start) / DAY_MS);
    if (i >= 0 && i < days) counts[i]++;
  }
  return { start: utcDay(start), counts };
}

class Amounts {
  private m = new Map<string, { spent: bigint; commission: bigint; creatorShare: bigint }>();
  add(asset: string, spent: bigint, commission: bigint, creatorShare: bigint) {
    if (spent === 0n && commission === 0n && creatorShare === 0n && this.m.has(asset)) return;
    const e = this.m.get(asset) ?? { spent: 0n, commission: 0n, creatorShare: 0n };
    e.spent += spent; e.commission += commission; e.creatorShare += creatorShare;
    this.m.set(asset, e);
  }
  list(meta: (asset: string) => AssetMeta): AssetAmount[] {
    return [...this.m.entries()]
      .map(([asset, e]) => ({ asset, ...meta(asset), spent: e.spent.toString(), commission: e.commission.toString(), creatorShare: e.creatorShare.toString() }))
      // ETH first, then tokens by symbol.
      .sort((a, b) => (a.asset === 'eth' ? -1 : b.asset === 'eth' ? 1 : a.symbol.localeCompare(b.symbol)));
  }
}

/** Adds one router run to an amount table (the token leg, plus the ETH leg of a token route). */
function addRunAmounts(t: Amounts, r: RouterRun, creatorShareBps: number) {
  t.add(r.asset, r.spent, r.fee, r.creatorCut);
  if (r.kind === 'token' && (r.ethSpent > 0n || r.ethFee > 0n)) {
    // The event does not report the ETH leg's creator cut; the router credits floor(fee × share).
    const cut = r.creator ? (r.ethFee * BigInt(creatorShareBps)) / 10_000n : 0n;
    t.add('eth', r.ethSpent, r.ethFee, cut);
  }
}

export interface AggregateInput {
  blocks: readonly BlockDef[];
  routerRuns: readonly RouterRun[];
  ledgerRuns: readonly LedgerRun[];
  cards: readonly StatsCard[];
  now: number;
  assetMeta: (asset: string) => AssetMeta;
  creatorShareBps: number;
  /** Chain id the router runs are on (GIWA Sepolia). */
  routerChainId: number;
  recentLimit?: number;
  topCards?: number;
}

interface Acc {
  times: number[];
  wallets: Set<string>;
  amounts: Amounts;
  byCard: Map<string, number>;
  /** The runs behind byCard, per card. */
  cardRuns: Map<string, CardRun[]>;
  router: number;
  ledger: number;
  recent: RunRef[];
}

/** Every figure the dashboard shows, from decoded runs, ledger rows and cards. */
export function aggregate(input: AggregateInput): Aggregate {
  const { blocks, now, assetMeta, creatorShareBps } = input;
  const index = blockIndex(blocks);
  const cardsById = new Map(input.cards.map((c) => [c.shortId, c]));
  const cardsByCardId = new Map(input.cards.map((c) => [c.cardId.toLowerCase(), c]));
  const fresh = (): Acc => ({ times: [], wallets: new Set(), amounts: new Amounts(), byCard: new Map(), cardRuns: new Map(), router: 0, ledger: 0, recent: [] });
  const acc = new Map<string, Acc>(blocks.map((b) => [b.id, fresh()]));
  const all: Acc = fresh();
  const countCard = (a: Acc, shortId: string, run: CardRun) => {
    a.byCard.set(shortId, (a.byCard.get(shortId) ?? 0) + 1);
    const list = a.cardRuns.get(shortId);
    if (list) list.push(run); else a.cardRuns.set(shortId, [run]);
  };
  let unmapped = 0;

  const routerTx = new Set<string>();
  for (const r of input.routerRuns) {
    routerTx.add(r.txHash.toLowerCase());
    const card = cardsByCardId.get(r.cardId.toLowerCase());
    all.times.push(r.at); all.wallets.add(r.sender); all.router++;
    addRunAmounts(all.amounts, r, creatorShareBps);
    const id = blockOfRun(r, index, card);
    const a = id ? acc.get(id) : undefined;
    if (!a) { unmapped++; continue; }
    a.times.push(r.at); a.wallets.add(r.sender); a.router++;
    addRunAmounts(a.amounts, r, creatorShareBps);
    if (card) countCard(a, card.shortId, { at: r.at, wallet: r.sender });
    const m = assetMeta(r.asset);
    a.recent.push({
      txHash: r.txHash, chainId: input.routerChainId, at: new Date(r.at).toISOString(), wallet: r.sender, shortId: card?.shortId ?? null, source: 'router',
      amount: { asset: r.asset, symbol: m.symbol, decimals: m.decimals, spent: r.spent.toString(), commission: r.fee.toString() },
    });
  }

  for (const l of input.ledgerRuns) {
    if (routerTx.has(l.txHash.toLowerCase())) continue;
    const card = cardsById.get(l.shortId);
    all.times.push(l.at); all.wallets.add(l.executor.toLowerCase()); all.ledger++;
    const id = blockOfLedgerRun(l, card, index);
    const a = id ? acc.get(id) : undefined;
    if (!a) continue;
    a.times.push(l.at); a.wallets.add(l.executor.toLowerCase()); a.ledger++;
    countCard(a, l.shortId, { at: l.at, wallet: l.executor.toLowerCase() });
    a.recent.push({ txHash: l.txHash, chainId: l.chainId, at: new Date(l.at).toISOString(), wallet: l.executor.toLowerCase(), shortId: l.shortId, source: 'ledger' });
  }

  // Cards using each block (any stage), newest first.
  const using = new Map<string, StatsCard[]>();
  for (const c of [...input.cards].filter((x) => !x.deleted).sort((x, y) => y.createdAt - x.createdAt)) {
    for (const id of new Set(c.stages.map((s) => s.blockId).filter((x): x is string => !!x))) using.set(id, [...(using.get(id) ?? []), c]);
  }

  const since = (ms: number, times: number[]) => times.filter((t) => t > now - ms && t <= now).length;
  const recentLimit = input.recentLimit ?? 25;
  const top = input.topCards ?? 5;
  const recent = new Map<string, RunRef[]>();
  const allCards = new Map<string, BlockDetail['allCards']>();
  const cardActivity = new Map<string, CardRun[]>();
  const out: BlockStats[] = blocks.map((b) => {
    const a = acc.get(b.id)!;
    a.recent.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
    recent.set(b.id, a.recent.slice(0, recentLimit));
    const cards = (using.get(b.id) ?? []).map((c) => ({ shortId: c.shortId, title: c.title, runs: a.byCard.get(c.shortId) ?? 0, createdAt: new Date(c.createdAt).toISOString() }));
    allCards.set(b.id, cards);
    // Exactly the runs `cards` counts: a run reaches a card here only when the card uses the block.
    for (const c of using.get(b.id) ?? []) {
      const runs = a.cardRuns.get(c.shortId);
      if (runs?.length) cardActivity.set(c.shortId, (cardActivity.get(c.shortId) ?? []).concat(runs));
    }
    const last = a.recent[0];
    return {
      id: b.id,
      measured: index.routed.has(b.id) ? 'router' : 'ledger',
      runs: { total: a.times.length, last24h: since(DAY_MS, a.times), last7d: since(7 * DAY_MS, a.times), router: a.router, ledger: a.ledger },
      wallets: a.wallets.size,
      amounts: a.amounts.list(assetMeta),
      cards: {
        count: cards.length,
        top: [...cards].filter((c) => c.runs > 0).sort((x, y) => y.runs - x.runs).slice(0, top).map(({ shortId, title, runs }) => ({ shortId, title, runs })),
      },
      lastRun: last ? { at: last.at, txHash: last.txHash, chainId: last.chainId } : null,
      trend: trendOf(a.times, now),
    };
  });

  return {
    totals: {
      cardsPublished: input.cards.length,
      creators: new Set(input.cards.map((c) => c.creator.toLowerCase())).size,
      verifiedRuns: input.ledgerRuns.length,
      routerRuns: input.routerRuns.length,
      runs: all.times.length,
      last24h: since(DAY_MS, all.times),
      last7d: since(7 * DAY_MS, all.times),
      wallets: all.wallets.size,
      blocks: blocks.length,
      blocksWithRuns: out.filter((b) => b.runs.total > 0).length,
    },
    amounts: all.amounts.list(assetMeta),
    trend: trendOf(all.times, now),
    blocks: out,
    recent,
    allCards,
    unmapped,
    cardActivity,
  };
}

/**
 * Runs per card, as the dashboard counts them: the sum of a card's runs over the blocks it uses
 * (router events, plus verified ledger runs whose transaction emitted no router event). Cards
 * without a run are absent. Used to rank the home page hero (lib/featured.ts).
 */
export function cardRuns(agg: Pick<Aggregate, 'allCards'>): Map<string, number> {
  const out = new Map<string, number>();
  for (const cards of agg.allCards.values()) {
    for (const c of cards) if (c.runs > 0) out.set(c.shortId, (out.get(c.shortId) ?? 0) + c.runs);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Creator earnings
// ---------------------------------------------------------------------------

export interface CreatorEarnings {
  account: string;
  /** Router runs that credited this account as the card creator. */
  runs: number;
  /** Lifetime creator share per asset (raw units, decimal strings). */
  earned: { asset: string; symbol: string; decimals: number; amount: string }[];
  cards: { shortId: string | null; title: string | null; runs: number; earned: { asset: string; symbol: string; decimals: number; amount: string }[] }[];
}

/** Lifetime creator share of `account` from router events, in total and per card. */
export function creatorEarnings(account: string, runs: readonly RouterRun[], cards: readonly StatsCard[], assetMeta: (asset: string) => AssetMeta, creatorShareBps: number): CreatorEarnings {
  const me = account.toLowerCase();
  const byCardId = new Map(cards.map((c) => [c.cardId.toLowerCase(), c]));
  const total = new Map<string, bigint>();
  const per = new Map<string, { card?: StatsCard; runs: number; amounts: Map<string, bigint> }>();
  let n = 0;
  const add = (m: Map<string, bigint>, asset: string, v: bigint) => { if (v > 0n || !m.has(asset)) m.set(asset, (m.get(asset) ?? 0n) + v); };
  for (const r of runs) {
    if (r.creator !== me) continue;
    n++;
    const card = byCardId.get(r.cardId.toLowerCase());
    const key = card?.shortId ?? '';
    const e = per.get(key) ?? { card, runs: 0, amounts: new Map() };
    e.runs++;
    add(total, r.asset, r.creatorCut); add(e.amounts, r.asset, r.creatorCut);
    if (r.kind === 'token' && r.ethFee > 0n) {
      const cut = (r.ethFee * BigInt(creatorShareBps)) / 10_000n;
      add(total, 'eth', cut); add(e.amounts, 'eth', cut);
    }
    per.set(key, e);
  }
  const list = (m: Map<string, bigint>) => [...m.entries()]
    .map(([asset, v]) => ({ asset, ...assetMeta(asset), amount: v.toString() }))
    .sort((a, b) => (a.asset === 'eth' ? -1 : b.asset === 'eth' ? 1 : a.symbol.localeCompare(b.symbol)));
  return {
    account: me,
    runs: n,
    earned: list(total),
    cards: [...per.values()]
      .sort((a, b) => b.runs - a.runs)
      .map((e) => ({ shortId: e.card?.shortId ?? null, title: e.card?.title ?? null, runs: e.runs, earned: list(e.amounts) })),
  };
}

// ---------------------------------------------------------------------------
// Creator dashboard
// ---------------------------------------------------------------------------

export type EarnedAmount = CreatorEarnings['earned'][number];

export interface CreatorCardRow {
  shortId: string;
  title: string;
  /** ISO time. */
  createdAt: string;
  /** The unified count: equals cardRuns(agg).get(shortId) ?? 0. */
  runs: number;
  last7d: number;
  /** Distinct wallets that ran the card, the creator excluded. */
  runners: number;
  lastRunAt: string | null;
  /** MOI credited to the creator for this card (creator_execute + card_create). */
  moi: number;
  earned: EarnedAmount[];
  /** The card's picture URL; absent when unknown. */
  icon?: string;
}

export interface CreatorCards {
  account: string;
  totals: { cards: number; runs: number; last7d: number; runners: number; moi: number; earned: EarnedAmount[] };
  trend: Trend;
  cards: CreatorCardRow[];
}

export interface CreatorCardsInput {
  account: string;
  agg: Pick<Aggregate, 'cardActivity'>;
  cards: readonly StatsCard[];
  /** creatorEarnings(account, …) over the same router runs. */
  earnings: Pick<CreatorEarnings, 'earned' | 'cards'>;
  /** The account's creator MOI, summed per card (shortId null for an event with no card). */
  moi: readonly { shortId: string | null; points: number }[];
  now: number;
}

/**
 * How the cards `account` published are doing: per card and in total, runs (the same count every
 * other surface shows, from aggregate's cardActivity), runs in the last 7 days, runners (wallets
 * other than the creator), the last run, creator MOI and the creator's share of the commission.
 * Sorted by runs, then newest; cards without a run are listed with zeros.
 */
export function creatorCards(input: CreatorCardsInput): CreatorCards {
  const me = input.account.toLowerCase();
  const { now } = input;
  const inWeek = (t: number) => t > now - 7 * DAY_MS && t <= now;
  const moiOf = new Map<string, number>();
  let moiTotal = 0;
  for (const m of input.moi) {
    moiTotal += m.points;
    if (m.shortId) moiOf.set(m.shortId, (moiOf.get(m.shortId) ?? 0) + m.points);
  }
  // A zero entry (an asset seen with no creator cut yet) is not "earned": the row shows none.
  const nonZero = (list: EarnedAmount[]) => list.filter((e) => e.amount !== '0');
  const earnedOf = new Map(input.earnings.cards.filter((c) => c.shortId).map((c) => [c.shortId!, nonZero(c.earned)]));
  const allTimes: number[] = [];
  const allRunners = new Set<string>();
  let last7d = 0;
  const rows = input.cards
    .filter((c) => c.creator.toLowerCase() === me && !c.deleted)
    .map((c): CreatorCardRow => {
      const runs = input.agg.cardActivity.get(c.shortId) ?? [];
      const runners = new Set<string>();
      let last = -Infinity;
      let week = 0;
      for (const r of runs) {
        allTimes.push(r.at);
        if (r.wallet !== me) { runners.add(r.wallet); allRunners.add(r.wallet); }
        if (r.at > last) last = r.at;
        if (inWeek(r.at)) week++;
      }
      last7d += week;
      return {
        shortId: c.shortId,
        title: c.title,
        createdAt: new Date(c.createdAt).toISOString(),
        runs: runs.length,
        last7d: week,
        runners: runners.size,
        lastRunAt: runs.length ? new Date(last).toISOString() : null,
        moi: moiOf.get(c.shortId) ?? 0,
        earned: earnedOf.get(c.shortId) ?? [],
        ...(c.icon ? { icon: c.icon } : {}),
      };
    })
    // ISO times of the same format sort as strings.
    .sort((a, b) => b.runs - a.runs || b.createdAt.localeCompare(a.createdAt) || a.shortId.localeCompare(b.shortId));
  return {
    account: me,
    totals: {
      cards: rows.length,
      runs: rows.reduce((n, r) => n + r.runs, 0),
      last7d,
      runners: allRunners.size,
      moi: moiTotal,
      earned: nonZero(input.earnings.earned),
    },
    trend: trendOf(allTimes, now),
    cards: rows,
  };
}

/** Token metadata the seed already knows: every routed or approved token, with its decimals. */
export function seedAssetMeta(blocks: readonly BlockDef[], symbols: Readonly<Record<string, string>>): Map<string, AssetMeta> {
  const m = new Map<string, AssetMeta>([['eth', { symbol: 'ETH', decimals: 18 }]]);
  for (const b of blocks) {
    const tr = b.tokenRoute;
    if (!tr) continue;
    const arg = (b.args as Array<{ source?: string; param?: string; unit?: unknown }>).find((a) => a.source === 'user' && a.param === tr.amountParam);
    const unit = arg?.unit;
    const decimals = unit === 'ether' ? 18 : typeof unit === 'object' && unit && 'decimals' in unit ? Number((unit as { decimals: number }).decimals) : undefined;
    if (decimals !== undefined) m.set(tr.tokenIn.toLowerCase(), { symbol: tr.symbol ?? symbols[tr.tokenIn.toLowerCase()] ?? 'tokens', decimals });
  }
  return m;
}
