import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { verifyCardDeleteSignature } from '@/lib/cards';
import { deleteCard } from '@/lib/card-delete';
import { heroCache } from '@/lib/featured';
import { giwaClient } from '@/lib/server-config';
import { errorReply, fail, json, options, rateLimit, readJson } from '@/lib/http';
import { logEvent } from '@/lib/log';

export const OPTIONS = options;

/**
 * DELETE /api/blinks/{shortId} — the card's creator deletes it. Body: { issuedAt, signature }, the
 * creator's EIP-712 DeleteCard signature (@jebi/core cardDeleteTypedData). The card is hidden, not
 * erased: it leaves every list, its link says it was deleted, it can no longer be run or
 * sponsored, and its +20 creation bonus is withdrawn. Deleting twice answers 200 again.
 */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ shortId: string }> }) {
  try {
    rateLimit(req, 'blinks-delete', 'write');
    const { shortId } = await ctx.params;
    if (!/^[0-9a-z]{4,16}$/.test(shortId)) return fail('invalid shortId');
    const body = (await readJson(req)) as { issuedAt?: unknown; signature?: unknown } | null;
    const issuedAt = body?.issuedAt;
    const signature = body?.signature;
    if (typeof issuedAt !== 'number' || !Number.isSafeInteger(issuedAt) || issuedAt <= 0) return fail('issuedAt must be a unix time in seconds');
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130,2048}$/.test(signature)) return fail('signature must be hex');
    const row = await prisma.blink.findUnique({ where: { shortId }, select: { creator: true, deletedAt: true } });
    if (!row) return fail('card not found', 404);
    const bad = await verifyCardDeleteSignature({ shortId, creator: row.creator, issuedAt }, signature as `0x${string}`, Math.floor(Date.now() / 1000),
      (args) => giwaClient.verifyTypedData(args as unknown as Parameters<typeof giwaClient.verifyTypedData>[0]));
    if (bad) {
      logEvent('card_delete_refused', { reason: 'signature', shortId }, 'warn');
      return fail(bad, 401);
    }
    const r = await deleteCard(prisma, shortId);
    if (r.status === 'missing') return fail('card not found', 404);
    if (r.status === 'deleted') {
      heroCache.clear();
      logEvent('card_deleted', { shortId, creator: row.creator, bonusWithdrawn: r.bonusWithdrawn });
    }
    return json({ shortId, deleted: true, bonusWithdrawn: r.status === 'deleted' ? r.bonusWithdrawn : 0 });
  } catch (e) {
    return errorReply(e, 'blinks-delete');
  }
}
