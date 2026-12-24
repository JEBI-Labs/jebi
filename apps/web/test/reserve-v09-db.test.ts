/**
 * The v0.9 daily limits against a real PostgreSQL (DATABASE_URL, migrations applied): parallel
 * requests cannot pass any of them. Skipped when no database is reachable. Rows are dated in 2099, so
 * they never mix with real ones, and are deleted afterwards.
 */
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PAYMASTER_V09_LIMITS, type PaymasterV09Limits } from '../src/lib/config';
import type { PaymasterReservation } from '../src/lib/erc7677';
import { reserveV09 } from '../src/lib/reserve-v09';

const url = process.env.DATABASE_URL;
const db = url ? new PrismaClient({ datasources: { db: { url } } }) : null;
let reachable = false;
const NOW = new Date('2099-07-15T10:00:00.000Z');
const cleanup = () => db!.sponsoredCall.deleteMany({ where: { createdAt: { gte: new Date('2099-07-01') } } });
const later = (s: number) => new Date(NOW.getTime() + s * 1000);
const limits = (over: Partial<PaymasterV09Limits> = {}): PaymasterV09Limits => ({ ...DEFAULT_PAYMASTER_V09_LIMITS, perWalletDaily: 2, globalDaily: 1000, newAccountsDaily: 1000, dailyBudgetWei: 10n ** 18n, ...over });
const row = (sender: string, over: Partial<PaymasterReservation> = {}): PaymasterReservation => ({
  sender, nonce: '0x0', shortId: 'dbtest01', stage: 0, target: '0xT', validUntil: NOW.getTime() / 1000 + 120, maxCostWei: 100n, createsAccount: false, ...over,
});
const take = (l: PaymasterV09Limits, r: PaymasterReservation, now = NOW) => reserveV09(db!, l, r, now);
const accepted = (rs: { ok: boolean }[]) => rs.filter((r) => r.ok).length;

beforeAll(async () => {
  try { await db!.sponsoredCall.count({ where: { maxCostWei: 1n } }); reachable = true; } catch { /* no database, or not migrated */ }
});
beforeEach(async (ctx) => { if (!reachable) ctx.skip(); await cleanup(); });
afterAll(async () => { if (reachable) await cleanup(); await db?.$disconnect(); });

describe('v0.9 daily limits (PostgreSQL)', () => {
  it('parallel requests stay within the global count, the new-account count and the wei budget', async () => {
    const burst = (l: PaymasterV09Limits, tag: string, over = {}) => Promise.all(Array.from({ length: 12 }, (_, i) => take(l, row(`0x${tag}${i}`, over))));
    expect(accepted(await burst(limits({ globalDaily: 5 }), 'a'))).toBe(5);
    await cleanup();
    const created = await burst(limits({ newAccountsDaily: 3 }), 'b', { createsAccount: true });
    expect(accepted(created)).toBe(3);
    expect(created.find((r) => !r.ok)).toEqual({ ok: false, reason: 'newAccounts' });
    expect(await take(limits({ newAccountsDaily: 3 }), row('0xexisting'))).toEqual({ ok: true }); // existing accounts are not affected
    await cleanup();
    const spent = await burst(limits({ dailyBudgetWei: 450n }), 'c');
    expect(accepted(spent)).toBe(4);
    expect(spent.find((r) => !r.ok)).toEqual({ ok: false, reason: 'budget' });
    expect(await take(limits({ dailyBudgetWei: 450n }), row('0xc99'), later(86_401))).toEqual({ ok: true }); // rolling 24 h
  });
  it('one account: retries for a nonce share a slot, new nonces do not, and a dearer retry needs budget', async () => {
    const l = limits();
    expect(await Promise.all([1, 2, 3].map(() => take(l, row('0xA'))))).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(await db!.sponsoredCall.count({ where: { account: '0xa' } })).toBe(1);
    await take(l, row('0xA', { maxCostWei: 300n, validUntil: later(200).getTime() / 1000 }));
    expect(await db!.sponsoredCall.findFirst({ where: { account: '0xa' } })).toMatchObject({ maxCostWei: 300n, validUntil: later(200), nonce: 'uop09:0' });
    expect(await take(limits({ dailyBudgetWei: 300n }), row('0xA', { maxCostWei: 301n }))).toEqual({ ok: false, reason: 'budget' });
    expect(await take(l, row('0xA', { nonce: '0x10' }))).toEqual({ ok: true });
    expect(await take(l, row('0xA', { nonce: '0x1' }))).toEqual({ ok: false, reason: 'account' }); // 0x1 is not mistaken for 0x10
  });
  it('after a refused or expired attempt the same nonce works again, as a new counted slot; never while it may run', async () => {
    const l = limits();
    await take(l, row('0xB'));
    const set = (status: string) => db!.sponsoredCall.updateMany({ where: { account: '0xb' }, data: { status } });
    await set('sending');
    expect(await take(l, row('0xB'))).toEqual({ ok: false, reason: 'pending' });
    expect(await take(l, row('0xB'), later(181))).toEqual({ ok: true });
    expect((await db!.sponsoredCall.findMany({ where: { account: '0xb' }, orderBy: { createdAt: 'asc' } })).map((r) => r.nonce)).toEqual(['uop09:0', 'uop09:0#2']);
    await set('failed');
    expect(await take(l, row('0xB'), later(182))).toEqual({ ok: false, reason: 'account' }); // both slots are used
  });
});
