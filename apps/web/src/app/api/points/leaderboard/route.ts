import { NextRequest, NextResponse } from 'next/server';
import { errorReply, options, rateLimit } from '@/lib/http';
import { prisma } from '@/lib/db';
import { CORS_HEADERS } from '@/lib/cors';
import { readMoiBadges } from "@/lib/moi-badges";
import { parseLimit } from '@/lib/cards';

export const OPTIONS = options;

/** GET /api/points/leaderboard?limit= — top accounts by total MOI points. */
export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'points', 'read');
  } catch (e) {
    return errorReply(e, 'points');
  }
  let limit: number;
  try {
    limit = parseLimit(req.nextUrl.searchParams.get('limit'), 20, 100);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400, headers: CORS_HEADERS });
  }
  const rows = await prisma.pointEvent.groupBy({
    by: ['account'],
    _sum: { points: true },
    orderBy: [{ _sum: { points: 'desc' } }, { account: 'asc' }],
    take: limit,
  });
  const badges = req.nextUrl.searchParams.get('badges') === '1'
    ? await readMoiBadges(rows.map((row) => row.account)) : undefined;
  return NextResponse.json({
    ...(badges && { badges }),
    leaderboard: rows.map((r, i) => ({ rank: i + 1, account: r.account, points: r._sum.points ?? 0 })),
  }, { headers: CORS_HEADERS });
}
