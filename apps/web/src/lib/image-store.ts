/** The Postgres image store (lib/images.ts ImageStore). Server only; no config imports, so tests can use it. */
import type { PrismaClient } from '@prisma/client';
import { prisma } from './db';
import { dayStart, decideReservation, type ImageStore, type Limits } from './images';

/** One advisory lock for every upload: at a few hundred a day, serialising them costs nothing. */
const UPLOAD_LOCK = 0x4a454249; // "JEBI"

/**
 * `insertWithinCaps` takes a transaction-scoped advisory lock, counts, decides and inserts inside
 * the same transaction, so two concurrent uploads can never both see "one left" (no
 * check-then-insert race). Taken-down uploads still count toward the day they were made.
 */
export function prismaImageStore(db: PrismaClient = prisma): ImageStore {
  return {
    async insertWithinCaps(img, limits: Limits) {
      return db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(${UPLOAD_LOCK}::bigint)) AS l`;
        const { now } = img;
        const since = dayStart(now);
        const [walletToday, globalToday, last] = await Promise.all([
          tx.uploadedImage.count({ where: { creator: img.creator, createdAt: { gte: since, lte: now } } }),
          tx.uploadedImage.count({ where: { createdAt: { gte: since, lte: now } } }),
          tx.uploadedImage.findFirst({ where: { creator: img.creator, createdAt: { lte: now } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
        ]);
        const decision = decideReservation({ walletToday, globalToday, lastUploadAt: last?.createdAt ?? null }, limits, now);
        if (decision.ok) {
          await tx.uploadedImage.create({
            data: {
              id: img.id, creator: img.creator, mime: img.mime, bytes: Buffer.from(img.bytes), size: img.bytes.length,
              width: img.width, height: img.height, createdAt: now,
            },
          });
        }
        return decision;
      }, { timeout: 15_000, maxWait: 15_000 });
    },
    async usage(creator, now) {
      const since = dayStart(now);
      const [wallet, global] = await Promise.all([
        creator ? db.uploadedImage.count({ where: { creator, createdAt: { gte: since } } }) : Promise.resolve(0),
        db.uploadedImage.count({ where: { createdAt: { gte: since } } }),
      ]);
      return { wallet, global };
    },
    async prune(before) {
      // Never-published, never-taken-down uploads only: a takedown row is the moderation record.
      const r = await db.uploadedImage.deleteMany({ where: { usedByCard: null, removedAt: null, createdAt: { lt: before } } });
      return r.count;
    },
  };
}

/** Takedown: clears the bytes and records the time. True when the image existed. */
export async function takeDown(id: string, now = new Date(), db: PrismaClient = prisma): Promise<boolean> {
  const r = await db.uploadedImage.updateMany({ where: { id }, data: { bytes: null, removedAt: now } });
  return r.count > 0;
}

/** A published-or-publishable upload: exists and is not taken down. */
export async function liveUpload(id: string, db: PrismaClient = prisma): Promise<boolean> {
  return !!(await db.uploadedImage.findFirst({ where: { id, removedAt: null }, select: { id: true } }));
}
