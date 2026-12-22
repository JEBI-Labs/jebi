import { NextResponse } from 'next/server';
import { ENTRY_POINT_ABI, ENTRY_POINT_V08 } from '@jebi/core';
import { NO_STORE } from '@/lib/cors';
import { featureFlags } from '@/lib/config';
import { CONFIG, giwaClient } from '@/lib/server-config';
import { relayerAccount } from '@/lib/relayer';
import { relayerQueue } from '@/lib/relayer-runtime';
import { paymaster } from '@/lib/paymaster-deps';
import { paymasterV09Deposit } from '@/lib/paymaster-v09-deps';
import { prisma } from '@/lib/db';
import { clientIp } from '@/lib/http';
import { limiter } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

type Band = 'ok' | 'low' | 'paused' | 'unknown' | 'off';

/** ok ≥ 4 × floor, low ≥ floor, paused below the floor. Never the number itself. */
export function band(balance: bigint | null, floor: bigint): Band {
  if (balance === null) return 'unknown';
  if (balance < floor) return 'paused';
  return balance >= floor * 4n ? 'ok' : 'low';
}

let cache: { at: number; body: unknown } | null = null;

/**
 * GET /api/health — what an operator (or an uptime monitor) needs, without secrets or amounts:
 * feature flags, configuration problems (names only), relayer balance band, paymaster deposit
 * band, relayer queue health, database reachability. Cached 15 s; rate limited per IP.
 */
export async function GET(req: Request) {
  if (!limiter.hit(`health:ip:${clientIp(req)}`, 30).ok) return NextResponse.json({ error: 'too many requests' }, { status: 429, headers: NO_STORE });
  if (cache && Date.now() - cache.at < 15_000) return NextResponse.json(cache.body, { headers: NO_STORE });
  const safe = async <T,>(p: () => Promise<T>): Promise<T | null> => { try { return await p(); } catch { return null; } };
  const [db, relayerBalance, deposit, queue, depositV09] = await Promise.all([
    safe(() => prisma.$queryRaw`SELECT 1`).then((r) => r !== null),
    relayerAccount ? safe(() => giwaClient.getBalance({ address: relayerAccount!.address })) : Promise.resolve(null),
    paymaster ? safe(() => giwaClient.readContract({ address: ENTRY_POINT_V08, abi: ENTRY_POINT_ABI, functionName: 'balanceOf', args: [paymaster!.address] }) as Promise<bigint>) : Promise.resolve(null),
    relayerAccount ? safe(() => relayerQueue()) : Promise.resolve(undefined),
    CONFIG.paymasterV09 ? safe(paymasterV09Deposit) : Promise.resolve(null),
  ]);
  const relayerBand: Band = !CONFIG.relayerKey ? 'off' : band(relayerBalance, CONFIG.sponsor?.minRelayerBalance ?? 500_000_000_000_000n);
  const depositBand: Band = !CONFIG.paymaster ? 'off' : band(deposit, CONFIG.paymaster.limits.minDeposit);
  const depositV09Band: Band = !CONFIG.paymasterV09 ? 'off' : band(depositV09, CONFIG.paymasterV09.limits.minDeposit);
  const q = queue ?? null;
  const queueState = !CONFIG.relayerKey ? 'off' : !q ? 'unknown' : q.healthy ? 'ok' : q.stuck > 0 ? 'stuck' : 'busy';
  const body = {
    ok: db && CONFIG.problems.length === 0 && relayerBand !== 'paused' && depositBand !== 'paused' && depositV09Band !== 'paused' && queueState !== 'stuck',
    features: featureFlags(CONFIG),
    problems: CONFIG.problems.map((p) => p.feature),
    database: db ? 'ok' : 'unreachable',
    relayer: { balance: relayerBand, queue: queueState, pending: q?.pending ?? null, oldestPendingSeconds: q?.oldestPendingSeconds ?? null },
    paymaster: { deposit: depositBand },
    paymasterV09: { deposit: depositV09Band },
    sponsorship: !CONFIG.sponsor ? 'off' : relayerBand === 'paused' || queueState === 'stuck' || queueState === 'busy' ? 'paused' : 'on',
  };
  cache = { at: Date.now(), body };
  return NextResponse.json(body, { headers: NO_STORE });
}
