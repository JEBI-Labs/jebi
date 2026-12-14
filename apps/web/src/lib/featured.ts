/**
 * The home page hero's cards (GET /api/cards?featured=1), configured without a code change
 * (lib/config.ts, docs/operations.md):
 *
 *   JEBI_FEATURED_CARDS     short ids dealt first, in this order
 *   JEBI_FEATURED_CREATORS  official wallets: the rest of their cards follow, newest first
 *   JEBI_FEATURED_EXCLUDE   short ids never dealt in the hero (both groups); they stay on /explore
 *
 * Slots left after the official group go to other creators' cards by runs (lib/stats.ts
 * cardRuns: what the dashboard counts), most first, ties newest first; then cards without a run,
 * newest first, so the fan is full even on a quiet site. Nothing configured = every slot by runs.
 * No card is dealt twice, and a card whose stages no longer resolve (`usable`) is never dealt.
 */
import { addressVariants } from './cards';
import type { FeaturedConfig } from './config';

/** The columns toCardListItem reads, as Prisma returns them. */
export interface FeaturedRow {
  id: string;
  shortId: string;
  template: string;
  creator: string;
  title: string;
  description: string;
  icon: string;
  params: string;
  createdAt: Date;
}

type In = { in: string[] };
type NotIn = { notIn: string[] };
/** The slice of PrismaClient this module uses (a fake in tests). */
export interface FeaturedDb {
  blink: {
    findMany(args: {
      where: { OR?: ({ shortId: In } | { creator: In })[]; shortId?: In | NotIn; creator?: NotIn; deletedAt: null };
      orderBy?: { createdAt?: 'desc'; id?: 'desc' }[];
      take?: number;
    }): Promise<FeaturedRow[]>;
  };
}

const NEWEST_FIRST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
const newer = (a: FeaturedRow, b: FeaturedRow) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
/** Upper bound on rows read per group, whatever the configuration. */
const MAX_READ = 200;

/** `rows` in the order of `ids`; ids with no row are skipped. */
export function inListedOrder<T extends { shortId: string }>(rows: T[], ids: string[]): T[] {
  const byId = new Map(rows.map((r) => [r.shortId, r]));
  return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
}

/**
 * The ids worth fetching for `slots` by-runs slots: the `slots + spare` most-run ids, plus every id
 * tied with the last of them (so the newest-first tie-break sees all of a tie), at most MAX_READ.
 */
export function rankedCandidates(runs: Map<string, number>, skip: (id: string) => boolean, slots: number, spare = 10): string[] {
  const sorted = [...runs].filter(([id, n]) => n > 0 && !skip(id)).sort((a, b) => b[1] - a[1]);
  const want = slots + spare;
  if (sorted.length <= want) return sorted.map(([id]) => id);
  const floor = sorted[want - 1][1];
  return sorted.filter(([, n], i) => i < want || n === floor).slice(0, MAX_READ).map(([id]) => id);
}

/**
 * The hero's rows, at most `limit`: (1) the listed ids, then the official creators' other cards,
 * newest first; (2) other cards by runs, most first, ties newest first; (3) cards without a run,
 * newest first. Excluded, unusable and already-dealt cards are skipped in every group.
 */
export async function heroRows(
  db: FeaturedDb, cfg: FeaturedConfig, runs: Map<string, number>, limit: number,
  usable: (row: FeaturedRow) => boolean = () => true,
): Promise<FeaturedRow[]> {
  const excluded = new Set(cfg.exclude);
  const official = cfg.creators.flatMap(addressVariants);
  const isOfficial = new Set(official);
  const out: FeaturedRow[] = [];
  const seen = new Set<string>();
  const deal = (rows: FeaturedRow[]) => {
    for (const r of rows) {
      if (out.length >= limit) return;
      if (seen.has(r.shortId) || excluded.has(r.shortId) || !usable(r)) continue;
      seen.add(r.shortId);
      out.push(r);
    }
  };

  // 1. JEBI's own cards: the listed ids in order, then the official wallets' other cards.
  if (cfg.cards.length || official.length) {
    const rows = await db.blink.findMany({
      where: { deletedAt: null, OR: [...(cfg.cards.length ? [{ shortId: { in: cfg.cards } }] : []), ...(official.length ? [{ creator: { in: official } }] : [])] },
      orderBy: NEWEST_FIRST, take: MAX_READ + cfg.cards.length,
    });
    deal(inListedOrder(rows, cfg.cards));
    deal(rows.filter((r) => isOfficial.has(r.creator)));
  }

  // 2. Other creators' cards by runs, most first, ties newest first.
  if (out.length < limit && runs.size) {
    const ids = rankedCandidates(runs, (id) => seen.has(id) || excluded.has(id), limit - out.length);
    if (ids.length) {
      const rows = await db.blink.findMany({ where: { shortId: { in: ids }, deletedAt: null } });
      deal(rows.filter((r) => !isOfficial.has(r.creator)).sort((a, b) => (runs.get(b.shortId) ?? 0) - (runs.get(a.shortId) ?? 0) || newer(a, b)));
    }
  }

  // 3. Fill: the newest of the rest, so the fan is full when few cards have runs.
  if (out.length < limit) {
    const skip = [...seen, ...excluded];
    const rows = await db.blink.findMany({
      where: { deletedAt: null, ...(skip.length ? { shortId: { notIn: skip } } : {}), ...(official.length ? { creator: { notIn: official } } : {}) },
      orderBy: NEWEST_FIRST, take: limit - out.length + 5,
    });
    deal(rows);
  }
  return out;
}

/** A tiny time-boxed memo (the hero is read on every home page visit). */
export function memo<T>(ttlMs: number, now = () => Date.now()) {
  const entries = new Map<string, { at: number; value: Promise<T> }>();
  return {
    get(key: string, load: () => Promise<T>): Promise<T> {
      const hit = entries.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.value;
      const value = load();
      entries.set(key, { at: now(), value });
      // A failed load is not kept: the next request tries again.
      value.catch(() => { if (entries.get(key)?.value === value) entries.delete(key); });
      return value;
    },
    clear() { entries.clear(); },
  };
}

/** The hero's response per limit, rebuilt at most once a minute per instance. */
export const heroCache = memo<{ items: unknown[]; nextCursor: null }>(60_000);
