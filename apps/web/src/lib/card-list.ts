/** Published cards, newest first: GET /api/cards and the MCP `find_cards` tool. */
import type { Prisma } from '@prisma/client';
import { prisma } from './db';
import { addressVariants, toCardListItem, type CardListItem } from './cards';
import { baseUrl, insensitive, router, routerV2 } from './server-config';
import { registryRecords } from './onchain-registry';
import { cardRunCounts } from './card-runs';
import { partnerSet } from './partners';

export interface CardQuery {
  /** Free text over title and description. */
  q?: string;
  /** Creator address (validated by the caller). */
  creator?: string;
  /** The last shortId of the previous page. */
  cursor?: string;
  limit: number;
}

export async function listCards({ q, creator, cursor, limit }: CardQuery): Promise<{ items: CardListItem[]; nextCursor: string | null }> {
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
  return {
    items: page.map((r) => toCardListItem(r, byId.get(r.shortId) ?? 0, { baseUrl, router, routerV2, onchain, partners: partnerSet() })),
    nextCursor: rows.length > limit ? page[page.length - 1].shortId : null,
  };
}
