/**
 * Daily limits of the v0.9 paymaster, taken atomically before anything is signed. Passkey accounts
 * are free to make, so per-account caps alone stop nobody: every signature also counts toward a
 * global number of operations, a number of new accounts, and a gas budget in wei (the worst-case
 * charge of each signature), all per rolling 24 h. The per-network cap is in the route (in memory).
 *
 * Rows are SponsoredCall, kind 'userop09' (or 'userop09-new' when the operation creates the account).
 * The nonce column holds "uop09:<hex nonce>", then "uop09:<hex nonce>#2" and so on: a new row, counted
 * again, is needed once an earlier attempt for that nonce was refused by the bundler or ran out of time.
 */
import type { PrismaClient } from '@prisma/client';
import type { PaymasterV09Limits } from './config';
import type { PaymasterReservation, PaymasterReserve } from './erc7677';
import { decideDaily, withLock } from './reservation';

export const KIND_V09 = 'userop09';
export const KIND_V09_NEW = 'userop09-new';
export const KINDS_V09 = [KIND_V09, KIND_V09_NEW];
export const uop09Key = (nonce: string) => `uop09:${BigInt(nonce).toString(16)}`;
/** Seconds after validUntil before an operation counts as over (clock and block drift). */
export const GRACE_SECONDS = 60;
const DAY_MS = 86_400_000;

export interface PriorAttempt { status: string; shortId: string; stage: number; validUntil: Date | null; createdAt: Date }

/**
 * What an earlier attempt for the same nonce means for a new signature:
 *  - 'reuse': signed in the last 24 h, never sent by JEBI, same card step. Same slot; at most one
 *    variant can run.
 *  - 'pending': handed to the bundler and still within its time. Its result is not known: refuse.
 *  - 'new': refused, over, or for another card step. Take a fresh slot.
 */
export function decidePrior(prior: PriorAttempt | null, row: { shortId: string; stage: number }, now: Date): 'new' | 'reuse' | 'pending' {
  if (!prior) return 'new';
  if (prior.status === 'signed') return prior.shortId === row.shortId && prior.stage === row.stage && prior.createdAt.getTime() >= now.getTime() - DAY_MS ? 'reuse' : 'new';
  if (prior.status !== 'sending' && prior.status !== 'submitted') return 'new';
  return prior.validUntil && prior.validUntil.getTime() + GRACE_SECONDS * 1000 < now.getTime() ? 'new' : 'pending';
}

export async function reserveV09(db: PrismaClient, limits: PaymasterV09Limits, row: PaymasterReservation, now = new Date()): Promise<PaymasterReserve> {
  const account = row.sender.toLowerCase();
  const key = uop09Key(row.nonce);
  const validUntil = new Date(row.validUntil * 1000);
  const kind = row.createsAccount ? KIND_V09_NEW : KIND_V09;
  return withLock(db, 'sponsor:userop09', async (tx): Promise<PaymasterReserve> => {
    const attempts = await tx.sponsoredCall.findMany({
      where: { account, kind: { in: KINDS_V09 }, OR: [{ nonce: key }, { nonce: { startsWith: `${key}#` } }] }, orderBy: { createdAt: 'desc' },
    });
    const prior = decidePrior(attempts[0] ?? null, row, now);
    if (prior === 'pending') return { ok: false, reason: 'pending' };

    const recent = { kind: { in: KINDS_V09 }, createdAt: { gte: new Date(now.getTime() - DAY_MS) } };
    const spent = (await tx.sponsoredCall.aggregate({ where: recent, _sum: { maxCostWei: true } }))._sum.maxCostWei ?? 0n;
    if (prior === 'reuse') {
      const old = attempts[0].maxCostWei ?? 0n;
      const cost = row.maxCostWei > old ? row.maxCostWei : old;
      if (spent - old + cost > limits.dailyBudgetWei) return { ok: false, reason: 'budget' };
      await tx.sponsoredCall.update({ where: { id: attempts[0].id }, data: { validUntil, maxCostWei: cost } });
      return { ok: true };
    }
    const [mine, all, created] = await Promise.all([
      tx.sponsoredCall.count({ where: { ...recent, account } }), tx.sponsoredCall.count({ where: recent }),
      tx.sponsoredCall.count({ where: { ...recent, kind: KIND_V09_NEW } }),
    ]);
    const d = decideDaily({ account: mine, global: all, lastAt: null }, { perAccount: limits.perWalletDaily, global: limits.globalDaily }, now);
    if (!d.ok) return { ok: false, reason: d.reason };
    if (row.createsAccount && created >= limits.newAccountsDaily) return { ok: false, reason: 'newAccounts' };
    if (spent + row.maxCostWei > limits.dailyBudgetWei) return { ok: false, reason: 'budget' };
    await tx.sponsoredCall.create({
      data: {
        account, nonce: attempts.length ? `${key}#${attempts.length + 1}` : key, kind, shortId: row.shortId, stage: row.stage,
        target: row.target.toLowerCase(), status: 'signed', validUntil, maxCostWei: row.maxCostWei, createdAt: now,
      },
    });
    return { ok: true };
  });
}
