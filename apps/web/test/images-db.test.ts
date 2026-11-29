/**
 * The upload caps and takedown against the real PostgreSQL (apps/web/.env DATABASE_URL, migration
 * 20261129180000_uploaded_image applied). Proves that parallel uploads cannot exceed the per-wallet
 * or global daily cap. Skipped when the database is not reachable.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { liveUpload, prismaImageStore, takeDown } from '../src/lib/image-store';
import { newImageId, type Limits, type StoredImage } from '../src/lib/images';

function databaseUrl(): string | undefined {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    return /^DATABASE_URL\s*=\s*"?([^"\n]+)"?/m.exec(readFileSync(resolve(__dirname, '../.env'), 'utf8'))?.[1];
  } catch {
    return undefined;
  }
}

const url = databaseUrl();
const db = url ? new PrismaClient({ datasources: { db: { url } } }) : null;
let reachable = false;
// A day nobody else writes to, so the global count is ours alone.
const DAY_START = new Date('2099-06-15T00:00:00.000Z');
const DAY_END = new Date('2099-06-16T00:00:00.000Z');
const DAY = new Date('2099-06-15T10:00:00.000Z');
const tag = `0xtest${Date.now().toString(16)}`;
const creator = (i: number) => `${tag}${String(i).padStart(4, '0')}`;
const bytes = new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/images/valid.webp')));
const image = (c: string, now = DAY): StoredImage => ({ id: newImageId(), creator: c, mime: 'image/webp', bytes, width: 200, height: 150, now });
const cleanup = () => db!.uploadedImage.deleteMany({ where: { createdAt: { gte: DAY_START, lt: DAY_END } } });

beforeAll(async () => {
  if (!db) return;
  try {
    await db.uploadedImage.count({ where: { id: '__probe__' } });
    reachable = true;
    await cleanup();
  } catch {
    reachable = false;
  }
});
afterAll(async () => {
  if (db && reachable) await cleanup();
  await db?.$disconnect();
});

const limits: Limits = { perWalletDaily: 10, globalDaily: 25, cooldownSeconds: 0 };

describe('upload caps on PostgreSQL', () => {
  it('40 parallel uploads from one wallet store exactly 10', async (ctx) => {
    if (!reachable) ctx.skip();
    const store = prismaImageStore(db!);
    const results = await Promise.all(Array.from({ length: 40 }, () => store.insertWithinCaps(image(creator(1)), limits)));
    expect(results.filter((r) => r.ok)).toHaveLength(10);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === 'wallet_cap')).toBe(true);
    expect(await db!.uploadedImage.count({ where: { creator: creator(1) } })).toBe(10);
  });

  it('parallel uploads from many wallets never pass the global cap', async (ctx) => {
    if (!reachable) ctx.skip();
    const store = prismaImageStore(db!);
    // 10 already used above; 50 wallets × 2 race for the remaining 15.
    const results = await Promise.all(Array.from({ length: 100 }, (_, i) => store.insertWithinCaps(image(creator(2 + (i % 50))), limits)));
    expect(results.filter((r) => r.ok)).toHaveLength(15);
    expect(await db!.uploadedImage.count({ where: { createdAt: { gte: DAY_START, lt: DAY_END } } })).toBe(25);
  });

  it('cool-down and takedown (bytes cleared, record kept, still counted)', async (ctx) => {
    if (!reachable) ctx.skip();
    const store = prismaImageStore(db!);
    const roomy: Limits = { perWalletDaily: 10, globalDaily: 1000, cooldownSeconds: 3 };
    const w = creator(99);
    const t0 = new Date('2099-06-15T12:00:00.000Z');
    const first = image(w, t0);
    expect((await store.insertWithinCaps(first, roomy)).ok).toBe(true);
    expect(await store.insertWithinCaps(image(w, new Date(t0.getTime() + 1000)), roomy)).toMatchObject({ ok: false, reason: 'cooldown', retryAfterSeconds: 2 });
    const row = await db!.uploadedImage.findUnique({ where: { id: first.id } });
    expect(row).toMatchObject({ creator: w, mime: 'image/webp', size: bytes.length, width: 200, height: 150, removedAt: null });
    expect(await liveUpload(first.id, db!)).toBe(true);

    expect(await takeDown(first.id, new Date(), db!)).toBe(true);
    const gone = await db!.uploadedImage.findUnique({ where: { id: first.id } });
    expect(gone?.bytes).toBeNull();
    expect(gone?.removedAt).toBeInstanceOf(Date);
    expect(gone?.creator).toBe(w); // the record of who uploaded it stays
    expect(await liveUpload(first.id, db!)).toBe(false);
    expect((await store.usage(w, t0)).wallet).toBe(1); // a takedown does not hand the slot back
    expect(await takeDown('doesnotexist0000', new Date(), db!)).toBe(false);

    // (prune() is not exercised here: it is global and this database may be shared.)
  });
});
