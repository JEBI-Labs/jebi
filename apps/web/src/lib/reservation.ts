/**
 * Atomic daily reservations (web audit P-3, S-2, M-4): the ONE way a capped resource is taken.
 * Count, decide and insert happen inside one PostgreSQL transaction that holds a
 * transaction-scoped advisory lock for the resource, so concurrent requests are serialised and can
 * never all see "one left". Used by the relayer sponsorship, the paymaster signatures and the
 * points ledger. Failed attempts are rows too, so they count toward the caps and the cool-down.
 */
import type { Prisma, PrismaClient } from '@prisma/client';

export interface DailyLimits {
  /** Per account per rolling 24 h. */
  perAccount: number;
  /** Overall per rolling 24 h. */
  global: number;
  /** Seconds between two reservations of one account (0 = none). */
  cooldownSeconds?: number;
}

export type Refusal = 'global' | 'account' | 'cooldown';
export type Decision = { ok: true } | { ok: false; reason: Refusal; retryAfter?: number };

const DAY_MS = 86_400_000;

/** The pure decision, unit-tested on its own. */
export function decideDaily(
  counts: { account: number; global: number; lastAt: Date | null }, limits: DailyLimits, now: Date,
): Decision {
  if (counts.global >= limits.global) return { ok: false, reason: 'global' };
  if (counts.account >= limits.perAccount) return { ok: false, reason: 'account' };
  const cd = (limits.cooldownSeconds ?? 0) * 1000;
  if (cd > 0 && counts.lastAt && now.getTime() - counts.lastAt.getTime() < cd) {
    return { ok: false, reason: 'cooldown', retryAfter: Math.ceil((counts.lastAt.getTime() + cd - now.getTime()) / 1000) };
  }
  return { ok: true };
}

export type Tx = Prisma.TransactionClient;

/** Takes the transaction-scoped advisory lock named `name` (released at commit/rollback). */
export async function advisoryLock(tx: Tx, name: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${name})::bigint)) AS l`;
}

/** Runs `fn` inside a transaction holding the advisory lock `name`. */
export function withLock<T>(db: PrismaClient, name: string, fn: (tx: Tx) => Promise<T>, timeoutMs = 20_000): Promise<T> {
  return db.$transaction(async (tx) => {
    await advisoryLock(tx, name);
    return fn(tx);
  }, { timeout: timeoutMs, maxWait: timeoutMs });
}

export interface ReserveArgs<T> {
  /** Advisory lock name: one per capped resource (e.g. "sponsor:relay"). */
  lock: string;
  account: string;
  limits: DailyLimits;
  now: Date;
  /** Rows of this resource since `since`, for `account` when given (every status counts). */
  count: (tx: Tx, since: Date, account?: string) => Promise<number>;
  /** The account's most recent row time (for the cool-down). */
  lastAt?: (tx: Tx, account: string) => Promise<Date | null>;
  /** Writes the reservation row; may throw (e.g. a unique-key replay), which rolls everything back. */
  insert: (tx: Tx) => Promise<T>;
}

export type Reserved<T> = { ok: true; row: T; usedByAccount: number } | (Decision & { ok: false; usedByAccount: number });

/** Count → decide → insert under one lock. */
export async function reserveDaily<T>(db: PrismaClient, a: ReserveArgs<T>): Promise<Reserved<T>> {
  return withLock(db, a.lock, async (tx) => {
    const since = new Date(a.now.getTime() - DAY_MS);
    const [account, global, lastAt] = await Promise.all([
      a.count(tx, since, a.account), a.count(tx, since), a.lastAt ? a.lastAt(tx, a.account) : Promise.resolve(null),
    ]);
    const d = decideDaily({ account, global, lastAt }, a.limits, a.now);
    if (!d.ok) return { ...d, usedByAccount: account };
    const row = await a.insert(tx);
    return { ok: true as const, row, usedByAccount: account };
  });
}

/**
 * The same semantics in memory, for unit tests and the regression suite: a promise-chain mutex
 * serialises reservations exactly like the advisory lock does.
 */
export function memoryReservations<R extends { account: string; at: number }>() {
  const rows: R[] = [];
  let chain: Promise<unknown> = Promise.resolve();
  return {
    rows,
    reserve(row: R, limits: DailyLimits, now: Date, check?: () => Promise<void> | void): Promise<Reserved<R>> {
      const run = chain.then(async () => {
        await check?.();
        const since = now.getTime() - DAY_MS;
        const live = rows.filter((r) => r.at >= since);
        const mine = live.filter((r) => r.account === row.account);
        const last = mine.length ? new Date(Math.max(...mine.map((r) => r.at))) : null;
        const d = decideDaily({ account: mine.length, global: live.length, lastAt: last }, limits, now);
        if (!d.ok) return { ...d, usedByAccount: mine.length } as Reserved<R>;
        rows.push(row);
        return { ok: true as const, row, usedByAccount: mine.length };
      });
      chain = run.catch(() => {});
      return run;
    },
  };
}
