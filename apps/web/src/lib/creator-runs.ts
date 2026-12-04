/**
 * GET /api/points/runs: verified runs of the cards an account created, by wallets other than that
 * account. A run is one PointClaim row on such a card; its MOI is what the ledger credited the
 * creator for it (creator_execute plus, on the run that paid it, the card_create bonus).
 *
 * Pure: the five queries are injected (deps), so attribution, the keyset cursor and the 30-day
 * floor are unit-tested with fakes (test/creator-runs.test.ts). The route wires them to Prisma.
 *
 * Cursor safety: claim rows can commit out of `createdAt` order (createdAt is fixed before the
 * ledger lock is taken, and instances can disagree on the clock). Clients therefore poll with
 * `since` = their newest createdAt minus a margin and dedupe by `id`; `after` only pages within one
 * poll. Paging is ascending, so following `next` never skips a row.
 */
import { POINT_REASONS } from '@jebi/core';
import { addressVariants } from './cards';

/** Older runs are not news: every query is floored at now − 30 days. */
export const RUNS_WINDOW_MS = 30 * 86_400_000;
/** Page size: the default and the maximum. */
export const RUNS_PAGE = 50;

export interface RunCursor { createdAt: Date; txHash: string }

export interface ClaimRow { txHash: string; shortId: string; createdAt: Date; chainId?: number }

export interface RunsDeps {
  /** shortIds of the cards whose stored creator is any of `variants`. */
  cardIds(variants: string[]): Promise<string[]>;
  /**
   * Claims on `ids` by executors other than `notExecutor`, created at or after `from` (and after
   * the keyset `after`, when given), ordered by (createdAt, txHash) — descending when `desc` — at
   * most `take` rows.
   */
  claims(args: { ids: string[]; notExecutor: string; from: Date; after?: RunCursor; take: number; desc: boolean }): Promise<ClaimRow[]>;
  /** The account's creator_execute events for these transactions. */
  creatorEvents(account: string, txHashes: string[]): Promise<Array<{ txHash: string | null; points: number }>>;
  /** The account's card_create events (txHash null) for these cards. */
  bonusEvents(account: string, ids: string[]): Promise<Array<{ shortId: string | null; points: number; createdAt: Date }>>;
  /** Titles for these cards. */
  titles(ids: string[]): Promise<Array<{ shortId: string; title: string }>>;
}

export interface RunItem {
  /** The transaction hash. */
  id: string;
  shortId: string;
  title: string;
  /** Every MOI the creator was credited for this run (may be 0). */
  moi: number;
  /** The card_create bonus paid on this run, else 0. */
  bonus: number;
  createdAt: string;
  /** The chain the transaction is on (for the explorer link), when the ledger row says. */
  chainId?: number;
}

export interface RunsPage {
  account: string;
  now: string;
  /** Opaque keyset of the last item when more rows follow; null on the last page. */
  next: string | null;
  items: RunItem[];
}

const HASH_RE = /^0x[0-9a-f]{64}$/;

/** `<ms>.<txHash>` in base64url. */
export function encodeCursor(c: RunCursor): string {
  return Buffer.from(`${c.createdAt.getTime()}.${c.txHash}`, 'utf8').toString('base64url');
}

/** The keyset from `after`, or null when it does not parse. */
export function decodeCursor(raw: string): RunCursor | null {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(raw)) return null;
  const m = /^(\d{1,15})\.(0x[0-9a-f]{64})$/.exec(Buffer.from(raw, 'base64url').toString('utf8'));
  if (!m) return null;
  const createdAt = new Date(Number(m[1]));
  return Number.isNaN(createdAt.getTime()) ? null : { createdAt, txHash: m[2] };
}

/** An ISO time for `since`, or null when it does not parse. */
export function parseSince(raw: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(raw)) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function creatorRuns(
  deps: RunsDeps,
  args: { account: string; since?: Date; after?: RunCursor; now: Date; limit?: number },
): Promise<RunsPage> {
  const lower = args.account.toLowerCase();
  const size = Math.min(Math.max(Math.floor(args.limit ?? RUNS_PAGE), 1), RUNS_PAGE);
  const floor = new Date(args.now.getTime() - RUNS_WINDOW_MS);
  const from = args.since && args.since > floor ? args.since : floor;
  const empty: RunsPage = { account: lower, now: args.now.toISOString(), next: null, items: [] };

  const ids = await deps.cardIds(addressVariants(args.account));
  if (!ids.length) return empty;

  // No since and no after: the account is new to the client, which wants the latest `size` runs only.
  const latest = !args.since && !args.after;
  const rows = await deps.claims({
    ids, notExecutor: lower, from, after: args.after, take: latest ? size : size + 1, desc: latest,
  });
  const more = !latest && rows.length > size;
  const page = (latest ? [...rows].reverse() : rows.slice(0, size)).filter((r) => HASH_RE.test(r.txHash));
  if (!page.length) return empty;

  const pageIds = [...new Set(page.map((r) => r.shortId))];
  const hashes = page.map((r) => r.txHash);
  const [creatorRows, bonusRows, titleRows] = await Promise.all([
    deps.creatorEvents(lower, hashes),
    deps.bonusEvents(lower, pageIds),
    deps.titles(pageIds),
  ]);

  const execMoi = new Map<string, number>();
  for (const e of creatorRows) if (e.txHash) execMoi.set(e.txHash, (execMoi.get(e.txHash) ?? 0) + e.points);
  // The bonus row is written in the same transaction as its claim, with the same createdAt.
  const bonusAt = new Map<string, number>();
  for (const b of bonusRows) if (b.shortId) bonusAt.set(`${b.shortId}@${b.createdAt.getTime()}`, b.points);
  const titles = new Map(titleRows.map((t) => [t.shortId, t.title]));

  const items = page.map((r): RunItem => {
    // One bonus per card: a key matches its first run only, even if another claim shared the millisecond.
    const key = `${r.shortId}@${r.createdAt.getTime()}`;
    const bonus = bonusAt.get(key) ?? 0;
    bonusAt.delete(key);
    return {
      id: r.txHash,
      shortId: r.shortId,
      title: titles.get(r.shortId) ?? '',
      moi: (execMoi.get(r.txHash) ?? 0) + bonus,
      bonus,
      createdAt: r.createdAt.toISOString(),
      ...(r.chainId !== undefined ? { chainId: r.chainId } : {}),
    };
  });
  const last = page[page.length - 1];
  return { ...empty, next: more ? encodeCursor({ createdAt: last.createdAt, txHash: last.txHash }) : null, items };
}

/** The reasons the deps read, re-exported so the route and the tests agree. */
export const RUN_REASONS = { creator: POINT_REASONS.creatorExecute, bonus: POINT_REASONS.cardCreate } as const;
