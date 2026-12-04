/**
 * How many times a card has run: ONE number, used by the card page, the card lists (/api/cards,
 * the home hero, /explore) and the dashboard alike.
 *
 * A run is counted the way the dashboard counts it (lib/stats.ts cardRuns): every JebiRouter event
 * for the card, plus every verified ledger run (PointClaim) whose transaction emitted no router
 * event. So a run counts whether or not anyone claimed points for it, and is never counted twice.
 *
 * The figure comes from the stats snapshot (rebuilt every 30 s). A caller never waits long for a
 * cold one: after RUNS_WAIT_MS it gets the previous snapshot, and only when there is none at all
 * (a fresh instance whose first scan is still running, or a failed one) the verified ledger alone,
 * which can only undercount.
 */
import { prisma } from './db';
import { cardRuns } from './stats';
import { statsSnapshotWithin } from './stats-source';

/** How long a caller waits for the snapshot (a cold one scans the router's logs). */
export const RUNS_WAIT_MS = 2500;

/** Runs of every card that has any (cards without a run are absent). */
export async function cardRunCounts(): Promise<Map<string, number>> {
  const snap = await statsSnapshotWithin(RUNS_WAIT_MS);
  if (snap) return cardRuns(snap.agg);
  const rows = await prisma.pointClaim.groupBy({ by: ['shortId'], _count: { _all: true } });
  return new Map(rows.map((c) => [c.shortId as string, c._count._all]));
}

/** Runs of one card. */
export async function cardRunCount(shortId: string): Promise<number> {
  return (await cardRunCounts()).get(shortId) ?? 0;
}
