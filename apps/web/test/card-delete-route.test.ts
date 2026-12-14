/** DELETE /api/blinks/{shortId}: only the creator's DeleteCard signature deletes a card. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { privateKeyToAccount } from 'viem/accounts';
import { cardDeleteTypedData } from '@jebi/core';

const creator = privateKeyToAccount('0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba');
const stranger = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const sign = (who: typeof creator, shortId: string, issuedAt: number, as = creator.address) =>
  who.signTypedData(cardDeleteTypedData({ shortId, creator: as, issuedAt }));

const db = vi.hoisted(() => ({ row: null as null | { creator: string; deletedAt: Date | null }, deleted: [] as string[] }));
vi.mock('@/lib/db', () => ({ prisma: { blink: { findUnique: async () => db.row } } }));
vi.mock('@/lib/card-delete', () => ({
  deleteCard: async (_: unknown, shortId: string) => {
    if (!db.row) return { status: 'missing' };
    if (db.row.deletedAt) return { status: 'already' };
    db.row.deletedAt = new Date(); db.deleted.push(shortId);
    return { status: 'deleted', bonusWithdrawn: 20 };
  },
}));
vi.mock('@/lib/server-config', async (orig) => ({ ...(await orig<object>()), giwaClient: { verifyTypedData: async () => false } }));

describe('DELETE /api/blinks/{shortId}', () => {
  beforeEach(() => { db.row = { creator: creator.address, deletedAt: null }; db.deleted = []; });
  const call = async (shortId: string, body: unknown) => {
    const { DELETE } = await import('../src/app/api/blinks/[shortId]/route');
    const req = new NextRequest(`https://jebi.app/api/blinks/${shortId}`, { method: 'DELETE', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const res = await DELETE(req, { params: Promise.resolve({ shortId }) });
    return { status: res.status, body: await res.json() };
  };
  const now = () => Math.floor(Date.now() / 1000);

  it('the creator deletes their card', async () => {
    const issuedAt = now();
    const r = await call('abcd1234', { issuedAt, signature: await sign(creator, 'abcd1234', issuedAt) });
    expect(r).toEqual({ status: 200, body: { shortId: 'abcd1234', deleted: true, bonusWithdrawn: 20 } });
    expect(db.deleted).toEqual(['abcd1234']);
  });

  it('anyone else is refused with 401, and nothing changes', async () => {
    const issuedAt = now();
    const r = await call('abcd1234', { issuedAt, signature: await sign(stranger, 'abcd1234', issuedAt, stranger.address) });
    expect(r.status).toBe(401);
    expect(db.deleted).toEqual([]);
  });

  it('unknown card 404, bad body 400, second delete 200 with nothing withdrawn', async () => {
    const issuedAt = now();
    const signature = await sign(creator, 'abcd1234', issuedAt);
    expect((await call('abcd1234', { issuedAt: 'x', signature })).status).toBe(400);
    db.row = null;
    expect((await call('abcd1234', { issuedAt, signature })).status).toBe(404);
    db.row = { creator: creator.address, deletedAt: new Date() };
    expect(await call('abcd1234', { issuedAt, signature })).toEqual({ status: 200, body: { shortId: 'abcd1234', deleted: true, bonusWithdrawn: 0 } });
  });
});
