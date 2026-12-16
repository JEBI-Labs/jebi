import { isPartner } from '@/lib/partners';
import { NextRequest } from 'next/server';
import { POINT_REASONS } from '@jebi/core';
import { errorReply, fail, json, options, rateLimit } from '@/lib/http';
import { prisma } from '@/lib/db';
import { ACCOUNT_RE } from '@/lib/points';
import { statsSnapshot } from '@/lib/stats-source';
import { STATS_CACHE, creatorCardsBody } from '@/lib/stats-api';

export const OPTIONS = options;

/** The account's creator MOI (creator_execute and card_create), summed per card. Ledger accounts are lowercase. */
async function creatorMoi(account: string) {
  const rows = await prisma.pointEvent.groupBy({
    by: ['shortId'],
    where: { account: account.toLowerCase(), reason: { in: [POINT_REASONS.creatorExecute, POINT_REASONS.cardCreate] } },
    _sum: { points: true },
  });
  return rows.map((r) => ({ shortId: r.shortId, points: r._sum.points ?? 0 }));
}

/** GET /api/stats/creators/{account}/cards — how a creator's cards are doing: runs, runners, MOI and commission, per card. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ account: string }> }) {
  try {
    rateLimit(req, 'stats', 'read');
    const { account } = await ctx.params;
    if (!ACCOUNT_RE.test(account)) return fail('invalid account');
    const [snapshot, moi] = await Promise.all([statsSnapshot(), creatorMoi(account)]);
    return json({ ...creatorCardsBody(snapshot, account, moi), ...(isPartner(account) && { partner: true }) }, 200, STATS_CACHE);
  } catch (e) {
    return errorReply(e, 'stats/creator-cards');
  }
}
