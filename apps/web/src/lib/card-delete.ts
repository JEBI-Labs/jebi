import type { PrismaClient } from '@prisma/client';
import { POINT_REASONS } from '@jebi/core';

export type DeleteResult = { status: 'deleted'; bonusWithdrawn: number } | { status: 'already' } | { status: 'missing' };

/**
 * Soft-deletes a card and withdraws its creation bonus, in one transaction. The card_create event
 * is kept at 0 points (not removed): its row is what stops the bonus from ever being paid again
 * for this card (the partial unique index on shortId), and it keeps the history readable.
 * creator_execute and execute credits already earned on runs stay as they are.
 */
export async function deleteCard(db: PrismaClient, shortId: string, now = new Date()): Promise<DeleteResult> {
  return db.$transaction(async (tx) => {
    const row = await tx.blink.findUnique({ where: { shortId }, select: { id: true, deletedAt: true } });
    if (!row) return { status: 'missing' as const };
    if (row.deletedAt) return { status: 'already' as const };
    const done = await tx.blink.updateMany({ where: { id: row.id, deletedAt: null }, data: { deletedAt: now } });
    if (done.count !== 1) return { status: 'already' as const };
    const bonus = await tx.pointEvent.findFirst({ where: { shortId, reason: POINT_REASONS.cardCreate }, select: { id: true, points: true } });
    if (bonus && bonus.points !== 0) await tx.pointEvent.update({ where: { id: bonus.id }, data: { points: 0 } });
    return { status: 'deleted' as const, bonusWithdrawn: bonus?.points ?? 0 };
  });
}
