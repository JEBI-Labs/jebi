import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { verifyCardSignature } from '@/lib/cards';
import { giwaClient } from '@/lib/server-config';
import { errorReply, fail, json, options, rateLimit, readJson } from '@/lib/http';
import { logEvent } from '@/lib/log';
import { cardContentHash, type CardContent } from '@jebi/core';

export const OPTIONS = options;

/**
 * POST /api/blinks/{shortId}/sign — the creator of a legacy (unsigned) card signs it in place.
 * Body: { issuedAt, signature } — the same EIP-712 PublishCard signature as publishing, over the
 * card's stored content. Only the stored creator's signature is accepted, the content cannot
 * change, and a card that is already signed is refused. The card keeps its shortId and link.
 */
/** GET — the stored content a legacy card's creator has to sign (public data; nothing secret). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ shortId: string }> }) {
  try {
    rateLimit(req, 'blinks-sign', 'read');
    const { shortId } = await ctx.params;
    const row = await prisma.blink.findUnique({ where: { shortId } });
    if (!row) return fail('card not found', 404);
    if (!row.legacy) return fail('this card is already signed', 409);
    let params: unknown;
    try { params = JSON.parse(row.params); } catch { return fail('this card cannot be signed', 410); }
    return json({ content: { template: row.template, creator: row.creator, title: row.title, description: row.description, ...(row.icon ? { icon: row.icon } : {}), params } });
  } catch (e) {
    return errorReply(e, 'blinks-sign');
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ shortId: string }> }) {
  try {
    rateLimit(req, 'blinks-sign', 'write');
    const { shortId } = await ctx.params;
    const body = (await readJson(req)) as { issuedAt?: unknown; signature?: unknown } | null;
    const issuedAt = body?.issuedAt;
    const signature = body?.signature;
    if (typeof issuedAt !== 'number' || !Number.isSafeInteger(issuedAt) || issuedAt <= 0) return fail('issuedAt must be a unix time in seconds');
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130,2048}$/.test(signature)) return fail('signature must be hex');
    const row = await prisma.blink.findUnique({ where: { shortId } });
    if (!row) return fail('card not found', 404);
    if (!row.legacy) return fail('this card is already signed', 409);
    let params: unknown;
    try { params = JSON.parse(row.params); } catch { return fail('this card cannot be signed', 410); }
    const content: CardContent = {
      template: row.template, creator: row.creator, title: row.title, description: row.description,
      ...(row.icon ? { icon: row.icon } : {}), params, issuedAt,
    } as CardContent;
    const bad = await verifyCardSignature(content, signature as `0x${string}`, Math.floor(Date.now() / 1000),
      (args) => giwaClient.verifyTypedData(args as unknown as Parameters<typeof giwaClient.verifyTypedData>[0]));
    if (bad) {
      logEvent('card_refused', { reason: 'signature', shortId }, 'warn');
      return fail(bad, 401);
    }
    const contentHash = cardContentHash(content);
    const done = await prisma.blink.updateMany({
      where: { id: row.id, legacy: true },
      data: { contentHash, signature, signedAt: new Date(issuedAt * 1000), legacy: false },
    });
    if (done.count !== 1) return fail('this card is already signed', 409);
    logEvent('card_signed', { shortId, creator: row.creator });
    return json({ shortId, signed: true });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return fail('this signed card was already published', 409);
    return errorReply(e, 'blinks-sign');
  }
}
