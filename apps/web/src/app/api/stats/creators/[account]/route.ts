import { NextRequest } from 'next/server';
import { errorReply, fail, json, options, rateLimit } from '@/lib/http';
import { ACCOUNT_RE } from '@/lib/points';
import { statsSnapshot } from '@/lib/stats-source';
import { STATS_CACHE, creatorBody } from '@/lib/stats-api';

export const OPTIONS = options;

/** GET /api/stats/creators/{account} — a creator's lifetime commission share, per asset and per card. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ account: string }> }) {
  try {
    rateLimit(req, 'stats', 'read');
    const { account } = await ctx.params;
    if (!ACCOUNT_RE.test(account)) return fail('invalid account');
    return json(creatorBody(await statsSnapshot(), account), 200, STATS_CACHE);
  } catch (e) {
    return errorReply(e, 'stats/creator');
  }
}
