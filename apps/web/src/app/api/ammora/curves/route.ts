import { NextRequest } from 'next/server';
import { AMMORA_CURVES, AMMORA_ROUTED_CURVES } from '@jebi/core';
import { errorReply, json, options, rateLimit } from '@/lib/http';
import { catalogSettings, curvesBody } from '@/lib/ammora-catalog';
import { currentScan, currentSnapshot } from '@/lib/ammora-catalog-runtime';

export const dynamic = 'force-dynamic';
export const OPTIONS = options;

/**
 * GET /api/ammora/curves — the Ammora curves the two Ammora buy blocks offer now (curve, token,
 * name, symbol, progress toward graduation in percent, 7-day net buy in wei of WETH, routed), and
 * when the list was last refreshed. `source: 'static'` until the first backfill of the factory's
 * logs has reached the head (`scan` shows its progress).
 */
export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'ammora-curves', 'read');
    const body = curvesBody(currentSnapshot(), catalogSettings(process.env).settings, AMMORA_CURVES, AMMORA_ROUTED_CURVES, currentScan());
    return json(body, 200, { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' });
  } catch (e) {
    return errorReply(e, 'ammora/curves');
  }
}
