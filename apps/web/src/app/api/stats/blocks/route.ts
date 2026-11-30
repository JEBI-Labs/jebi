import { NextRequest } from 'next/server';
import { errorReply, json, options, rateLimit } from '@/lib/http';
import { statsSnapshot } from '@/lib/stats-source';
import { STATS_CACHE, blocksBody } from '@/lib/stats-api';

export const OPTIONS = options;

/** GET /api/stats/blocks — every registry block with its facts and figures. */
export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'stats', 'read');
    return json(await blocksBody(await statsSnapshot()), 200, STATS_CACHE);
  } catch (e) {
    return errorReply(e, 'stats/blocks');
  }
}
