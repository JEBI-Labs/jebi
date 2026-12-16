import { NextRequest } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { errorReply, fail, json, options, rateLimit } from '@/lib/http';
import { ADDRESS_RE, addressVariants, parseLimit, toCardListItem } from '@/lib/cards';
import { CONFIG, baseUrl, insensitive, router, routerV2 } from '@/lib/server-config';
import { registryRecords } from '@/lib/onchain-registry';
import { heroCache, heroRows } from '@/lib/featured';
import { safeStageSummaries } from '@/lib/call-logic';
import { cardRunCounts } from '@/lib/card-runs';
import { partnerSet } from '@/lib/partners';

const bad = (error: string) => fail(error);

export const OPTIONS = options;

/**
 * GET /api/cards?featured=1&limit= — the home page hero's cards (lib/featured.ts): JEBI_FEATURED_CARDS
 * in order and the JEBI_FEATURED_CREATORS' other cards, then other cards by runs, then the newest;
 * never JEBI_FEATURED_EXCLUDE. Same shape as the list, one page (nextCursor null); q, creator and
 * cursor are ignored. Built at most once a minute per instance, and cacheable for 30 s.
 */
async function featured(limit: number) {
  try {
    const body = await heroCache.get(String(limit), async () => {
      const [onchain, runs] = await Promise.all([registryRecords(), cardRunCounts()]);
      const opts = { baseUrl, router, routerV2, onchain, partners: partnerSet() };
      const rows = await heroRows(prisma, CONFIG.featured, runs, limit, (r) => safeStageSummaries(r, opts).length > 0);
      return { items: rows.map((r) => toCardListItem(r, runs.get(r.shortId) ?? 0, opts)), nextCursor: null };
    });
    return json(body, 200, { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' });
  } catch (e) {
    return errorReply(e, 'cards_featured');
  }
}

/** GET /api/cards?q=&creator=&cursor=&limit= — cards newest first. `featured=1`: see above. */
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
  if (sp.get('featured') === '1') return featured(limit);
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
      { deletedAt: null },
    ],
  };
  const rows = await prisma.blink.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { shortId: cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, limit);
  // Runs as every surface counts them (lib/card-runs.ts).
  const byId = page.length ? await cardRunCounts() : new Map<string, number>();
  const onchain = await registryRecords();
  return json({
    items: page.map((r) => toCardListItem(r, byId.get(r.shortId) ?? 0, { baseUrl, router, routerV2, onchain, partners: partnerSet() })),
    nextCursor: rows.length > limit ? page[page.length - 1].shortId : null,
  });
}
