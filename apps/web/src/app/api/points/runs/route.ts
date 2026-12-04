import type { NextRequest } from 'next/server';
import { errorReply, fail, json, options, rateLimit } from '@/lib/http';
import { prisma } from '@/lib/db';
import { parseLimit } from '@/lib/cards';
import { ACCOUNT_RE } from '@/lib/points';
import {
  creatorRuns, decodeCursor, parseSince, RUN_REASONS, RUNS_PAGE, type RunCursor, type RunsDeps,
} from '@/lib/creator-runs';

export const OPTIONS = options;

const deps: RunsDeps = {
  cardIds: async (variants) =>
    (await prisma.blink.findMany({ where: { creator: { in: variants } }, select: { shortId: true } })).map((b) => b.shortId),
  claims: ({ ids, notExecutor, from, after, take, desc }) => {
    const order = desc ? 'desc' : 'asc';
    return prisma.pointClaim.findMany({
      where: {
        shortId: { in: ids },
        executor: { not: notExecutor },
        createdAt: { gte: from },
        ...(after && {
          OR: [
            { createdAt: { gt: after.createdAt } },
            { createdAt: after.createdAt, txHash: { gt: after.txHash } },
          ],
        }),
      },
      orderBy: [{ createdAt: order }, { txHash: order }],
      take,
      select: { txHash: true, shortId: true, createdAt: true, chainId: true },
    });
  },
  creatorEvents: (account, txHashes) =>
    prisma.pointEvent.findMany({
      where: { account, reason: RUN_REASONS.creator, txHash: { in: txHashes } },
      select: { txHash: true, points: true },
    }),
  bonusEvents: (account, ids) =>
    prisma.pointEvent.findMany({
      where: { account, reason: RUN_REASONS.bonus, shortId: { in: ids } },
      select: { shortId: true, points: true, createdAt: true },
    }),
  titles: (ids) => prisma.blink.findMany({ where: { shortId: { in: ids } }, select: { shortId: true, title: true } }),
};

/**
 * GET /api/points/runs?account=0x…&since=ISO&after=cursor&limit=1–50 — verified runs of the account's cards by
 * other wallets, ascending, 30 days at most (lib/creator-runs.ts). Read-only, no caching promise.
 */
export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'points-runs', 'read');
    const sp = req.nextUrl.searchParams;
    const account = sp.get('account')?.trim() ?? '';
    if (!ACCOUNT_RE.test(account)) return fail('invalid account');
    let limit: number;
    try {
      limit = parseLimit(sp.get('limit'), RUNS_PAGE, RUNS_PAGE);
    } catch (e) {
      return fail((e as Error).message);
    }
    let since: Date | undefined;
    const rawSince = sp.get('since');
    if (rawSince) {
      const d = parseSince(rawSince);
      if (!d) return fail('invalid since');
      since = d;
    }
    let after: RunCursor | undefined;
    const rawAfter = sp.get('after');
    if (rawAfter) {
      const c = decodeCursor(rawAfter);
      if (!c) return fail('invalid after');
      after = c;
    }
    return json(await creatorRuns(deps, { account, since, after, limit, now: new Date() }));
  } catch (e) {
    return errorReply(e, 'points-runs');
  }
}
