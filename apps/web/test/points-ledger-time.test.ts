import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { recordClaim, type ClaimInput } from '../src/lib/points-ledger';

/**
 * /api/points/runs matches a card_create bonus to its run by (shortId, createdAt). This guard
 * keeps the ledger writing both rows with the same createdAt, with a fake transaction (no DB).
 */
function fakeDb() {
  const writes: { claims: Array<{ createdAt: Date }>; events: Array<{ reason: string; createdAt: Date; txHash: string | null }> } = { claims: [], events: [] };
  const tx = {
    $queryRaw: async () => [],
    pointClaim: {
      findUnique: async () => null,
      aggregate: async () => ({ _sum: { executorPoints: 0, freePoints: 0 } }),
      create: async ({ data }: { data: { createdAt: Date } }) => { writes.claims.push(data); return data; },
    },
    pointEvent: {
      aggregate: async () => ({ _sum: { points: 0 } }),
      findFirst: async () => null,
      findMany: async () => [],
      count: async () => 0,
      create: async ({ data }: { data: { reason: string; createdAt: Date; txHash: string | null } }) => { writes.events.push(data); return data; },
    },
    blink: { findMany: async () => [] },
  };
  const db = { $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  return { db, writes };
}

const LIMITS = { perAccountDaily: 100, perAccountPerCardDaily: 100, freePerAccountDaily: 100, perCardDaily: 100, perCreatorDaily: 100, cardCreatePerCreatorDaily: 100 };
const CLAIM: ClaimInput = {
  txHash: `0x${'ab'.repeat(32)}`, shortId: 'aaaa1111', creator: '0x1111111111111111111111111111111111111111',
  executor: '0x2222222222222222222222222222222222222222', chainId: 91342, stage: 0, units: 1, free: false, legacyCard: false,
};

describe('recordClaim timestamps', () => {
  it('writes the PointClaim and the card_create bonus with the same createdAt', async () => {
    const { db, writes } = fakeDb();
    const res = await recordClaim(db, CLAIM, LIMITS);
    expect(res.status).toBe('credited');
    expect(writes.claims).toHaveLength(1);
    const bonus = writes.events.find((e) => e.reason === 'card_create');
    expect(bonus).toBeDefined();
    expect(bonus!.txHash).toBeNull();
    expect(bonus!.createdAt.getTime()).toBe(writes.claims[0].createdAt.getTime());
    for (const e of writes.events) expect(e.createdAt.getTime()).toBe(writes.claims[0].createdAt.getTime());
  });
});
