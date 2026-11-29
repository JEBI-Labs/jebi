import { NextRequest, NextResponse } from 'next/server';
import { errorReply, options, rateLimit } from '@/lib/http';
import { prisma } from '@/lib/db';
import { CORS_HEADERS } from '@/lib/cors';
import { parseLimit } from '@/lib/cards';
import { ACCOUNT_RE } from '@/lib/points';

export const OPTIONS = options;

/** GET /api/points?account=0x…&limit= — total MOI points plus the most recent events. */
export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'points', 'read');
  } catch (e) {
    return errorReply(e, 'points');
  }
  const sp = req.nextUrl.searchParams;
  const account = sp.get('account')?.trim() ?? '';
  if (!ACCOUNT_RE.test(account)) return NextResponse.json({ error: 'invalid account' }, { status: 400, headers: CORS_HEADERS });
  let limit: number;
  try {
    limit = parseLimit(sp.get('limit'), 20, 100);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400, headers: CORS_HEADERS });
  }
  const lower = account.toLowerCase();
  const [sum, events] = await Promise.all([
    prisma.pointEvent.aggregate({ where: { account: lower }, _sum: { points: true }, _count: { _all: true } }),
    prisma.pointEvent.findMany({ where: { account: lower }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit }),
  ]);
  return NextResponse.json({
    account: lower,
    total: sum._sum.points ?? 0,
    eventCount: sum._count._all,
    events: events.map((e) => ({
      reason: e.reason, points: e.points, txHash: e.txHash, shortId: e.shortId,
      stage: e.stage, chainId: e.chainId, createdAt: e.createdAt.toISOString(),
    })),
  }, { headers: CORS_HEADERS });
}
