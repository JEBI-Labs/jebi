import { NextRequest } from 'next/server';
import { blockRegistry } from '@jebi/core';
import { errorReply, fail, json, options, rateLimit } from '@/lib/http';
import { statsSnapshot } from '@/lib/stats-source';
import { STATS_CACHE, blockBody } from '@/lib/stats-api';

export const OPTIONS = options;

/** GET /api/stats/blocks/{id} — one block: figures, recent runs and every card that uses it. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    rateLimit(req, 'stats', 'read');
    const { id } = await ctx.params;
    if (!blockRegistry.get(id)) return fail('unknown block', 404);
    const body = await blockBody(await statsSnapshot(), id);
    if (!body) return fail('unknown block', 404);
    return json(body, 200, STATS_CACHE);
  } catch (e) {
    return errorReply(e, 'stats/block');
  }
}
