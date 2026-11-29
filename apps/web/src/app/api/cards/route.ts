import { NextRequest } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { errorReply, fail, json, options, rateLimit } from '@/lib/http';
import { ADDRESS_RE, addressVariants, parseLimit, toCardListItem } from '@/lib/cards';
import { baseUrl, insensitive, router, routerV2 } from '@/lib/server-config';
import { registryRecords } from '@/lib/onchain-registry';

const bad = (error: string) => fail(error);

export const OPTIONS = options;

/** GET /api/cards?q=&creator=&cursor=&limit= — cards newest first. */
export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'cards', 'read');
  } catch (e) {
    return errorReply(e, 'cards');
  }
  const sp = req.nextUrl.searchParams;
  let limit: number;
  try {
    limit = parseLimit(sp.get('limit'), 20, 50);
  } catch (e) {
    return bad((e as Error).message);
  }
  const q = sp.get('q')?.trim().slice(0, 80);
  const creator = sp.get('creator')?.trim();
  if (creator && !ADDRESS_RE.test(creator)) return bad('invalid creator');
  const cursor = sp.get('cursor') || undefined;
  if (cursor && !/^[0-9a-z]{4,16}$/.test(cursor)) return bad('invalid cursor');

  const where: Prisma.BlinkWhereInput = {
    AND: [
      q ? { OR: [
        { title: { contains: q, ...insensitive } as Prisma.StringFilter },
        { description: { contains: q, ...insensitive } as Prisma.StringFilter },
      ] } : {},
      creator ? { creator: { in: addressVariants(creator) } } : {},
    ],
  };
  const rows = await prisma.blink.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { shortId: cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, limit);
  // Confirmed executions: one PointClaim per verified transaction.
  const counts = page.length
    ? await prisma.pointClaim.groupBy({
      by: ['shortId'],
      where: { shortId: { in: page.map((r) => r.shortId) } },
      _count: { _all: true },
    })
    : [];
  const byId = new Map(counts.map((c) => [c.shortId, c._count._all]));
  const onchain = await registryRecords();
  return json({
    items: page.map((r) => toCardListItem(r, byId.get(r.shortId) ?? 0, { baseUrl, router, routerV2, onchain })),
    nextCursor: rows.length > limit ? page[page.length - 1].shortId : null,
  });
}
