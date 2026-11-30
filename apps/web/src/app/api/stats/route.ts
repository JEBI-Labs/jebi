import { NextRequest } from 'next/server';
import { errorReply, json, options, rateLimit } from '@/lib/http';
import { statsSnapshot } from '@/lib/stats-source';
import { STATS_CACHE, overallBody } from '@/lib/stats-api';

export const OPTIONS = options;

/** GET /api/stats — totals over every block: runs, wallets, cards, amounts routed and commission. */
export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'stats', 'read');
    return json(overallBody(await statsSnapshot()), 200, STATS_CACHE);
  } catch (e) {
    return errorReply(e, 'stats');
  }
}
