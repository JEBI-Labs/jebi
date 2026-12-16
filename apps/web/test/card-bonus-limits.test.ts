/**
 * Creation bonus limits (lib/points-ledger.ts): the +20 card_create bonus is paid once per distinct
 * card per creator (lib/card-signature.ts) and at most cardCreatePerCreatorDaily times per creator
 * per 24 h; JEBI-verified creators have neither limit. Points already paid are never touched.
 */
import { describe, it, expect } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { POINT_REASONS } from '@jebi/core';
import { recordClaim, decideCredits, type ClaimInput, type Usage } from '../src/lib/points-ledger';
import { cardSignature } from '../src/lib/card-signature';
import { DEFAULT_POINTS_LIMITS } from '../src/lib/config';

const CREATOR = '0x1111111111111111111111111111111111111111';
const MINT = JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {}, label: 'Mint NFT' }] });
const MINT_OTHER_LABEL = JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {}, label: 'Grab it' }] });
const TIP = (to: string) => JSON.stringify({ stages: [{ blockId: 'jebi.eth.transfer', params: { recipient: to, amount: '0.001' } }] });

describe('cardSignature', () => {
  it('ignores button labels and address case, not blocks or params', () => {
    expect(cardSignature('chain', MINT)).toBe(cardSignature('chain', MINT_OTHER_LABEL));
    expect(cardSignature('chain', TIP('0xAbCdEf0000000000000000000000000000000001'))).toBe(cardSignature('chain', TIP('0xabcdef0000000000000000000000000000000001')));
    expect(cardSignature('chain', TIP('0x0000000000000000000000000000000000000001'))).not.toBe(cardSignature('chain', TIP('0x0000000000000000000000000000000000000002')));
    expect(cardSignature('chain', MINT)).not.toBe(cardSignature('chain', TIP('0x0000000000000000000000000000000000000001')));
  });
});

const usage = (over: Partial<Usage> = {}): Usage => ({
  executorUnits: 0, executorCardUnits: 0, executorFreeUnits: 0, cardCreatorUnits: 0, creatorUnits: 0, cardBonusPaid: false, ...over,
});
const claim = (over: Partial<ClaimInput> = {}): ClaimInput => ({
  txHash: `0x${'ab'.repeat(32)}`, shortId: 'card0001', creator: CREATOR, executor: '0x2222222222222222222222222222222222222222',
  chainId: 91342, stage: 0, units: 1, free: false, legacyCard: false, ...over,
});
const bonus = (credits: { reason: string }[]) => credits.some((c) => c.reason === POINT_REASONS.cardCreate);

describe('decideCredits: creation bonus', () => {
  const L = DEFAULT_POINTS_LIMITS;
  it('default limit is 3 a day', () => expect(L.cardCreatePerCreatorDaily).toBe(3));

  it('paid under the daily limit, held back at it; run credits are unchanged either way', () => {
    expect(bonus(decideCredits(claim(), usage({ creatorBonusesToday: 2 }), L).credits)).toBe(true);
    const held = decideCredits(claim(), usage({ creatorBonusesToday: 3 }), L);
    expect(bonus(held.credits)).toBe(false);
    expect(held.capped).toContain('creator daily creation bonus limit reached');
    expect(held.credits.map((c) => c.reason).sort()).toEqual([POINT_REASONS.creatorExecute, POINT_REASONS.execute].sort());
  });

  it('never for a duplicate of a card already paid', () => {
    const d = decideCredits(claim(), usage({ duplicateBonusPaid: true }), L);
    expect(bonus(d.credits)).toBe(false);
    expect(d.capped).toContain('creation bonus already paid for an identical card');
  });

  it('JEBI-verified creators: neither limit applies', () => {
    expect(bonus(decideCredits(claim({ verifiedCreator: true }), usage({ creatorBonusesToday: 50, duplicateBonusPaid: true }), L).credits)).toBe(true);
  });

  it('still once per card', () => {
    expect(bonus(decideCredits(claim({ verifiedCreator: true }), usage({ cardBonusPaid: true }), L).credits)).toBe(false);
  });
});

/** An in-memory Blink + PointEvent + PointClaim store answering the ledger's queries. */
function store(cards: { shortId: string; params: string }[]) {
  const blinks = cards.map((c) => ({ ...c, template: 'chain', creator: CREATOR }));
  const events: { account: string; reason: string; points: number; shortId: string | null; createdAt: Date; txHash: string | null }[] = [];
  const claims: { txHash: string; executor: string; shortId: string; createdAt: Date; executorPoints: number; freePoints: number }[] = [];
  type W = { account?: string; reason?: string | { in: string[] }; points?: { gt: number }; shortId?: string | { in: string[] }; createdAt?: { gte: Date } };
  const match = (e: (typeof events)[number], w: W) =>
    (!w.account || e.account === w.account) &&
    (!w.reason || (typeof w.reason === 'string' ? e.reason === w.reason : w.reason.in.includes(e.reason))) &&
    (!w.points || e.points > w.points.gt) &&
    (!w.shortId || (typeof w.shortId === 'string' ? e.shortId === w.shortId : w.shortId.in.includes(e.shortId!))) &&
    (!w.createdAt || e.createdAt >= w.createdAt.gte);
  const tx = {
    $queryRaw: async () => [],
    pointClaim: {
      findUnique: async ({ where }: { where: { txHash: string } }) => claims.find((c) => c.txHash === where.txHash) ?? null,
      aggregate: async () => ({ _sum: { executorPoints: 0, freePoints: 0 } }),
      create: async ({ data }: { data: (typeof claims)[number] }) => { claims.push(data); return data; },
    },
    pointEvent: {
      aggregate: async () => ({ _sum: { points: 0 } }),
      findFirst: async ({ where }: { where: W }) => events.find((e) => match(e, where)) ?? null,
      findMany: async ({ where }: { where: W }) => events.filter((e) => match(e, where)),
      count: async ({ where }: { where: W }) => events.filter((e) => match(e, where)).length,
      create: async ({ data }: { data: (typeof events)[number] }) => { events.push(data); return data; },
    },
    blink: { findMany: async () => blinks },
  };
  const db = { $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  return { db, events };
}

let n = 0;
const run = (shortId: string, over: Partial<ClaimInput> = {}) =>
  claim({ shortId, txHash: `0x${(++n).toString(16).padStart(64, '0')}`, executor: `0x${(n + 1000).toString(16).padStart(40, '0')}`, ...over });
const L = DEFAULT_POINTS_LIMITS;
const bonuses = (events: { reason: string; points: number }[]) => events.filter((e) => e.reason === POINT_REASONS.cardCreate && e.points > 0).length;

describe('recordClaim: the farming pattern (one creator, the same free mint, many cards)', () => {
  it('ten identical cards renamed: one bonus, not ten', async () => {
    const cards = Array.from({ length: 10 }, (_, i) => ({ shortId: `dup${i}0000`, params: i % 2 ? MINT : MINT_OTHER_LABEL }));
    const { db, events } = store(cards);
    for (const c of cards) await recordClaim(db, run(c.shortId), L);
    expect(bonuses(events)).toBe(1);
  });

  it('distinct cards: at most 3 bonuses a day, the rest paid once the 24 h window allows', async () => {
    const cards = Array.from({ length: 5 }, (_, i) => ({ shortId: `tip${i}0000`, params: TIP(`0x${String(i + 1).padStart(40, '0')}`) }));
    const { db, events } = store(cards);
    const day1 = new Date('2026-12-16T00:00:00Z');
    for (const c of cards) await recordClaim(db, run(c.shortId), L, day1);
    expect(bonuses(events)).toBe(3);
    const day2 = new Date('2026-12-17T01:00:00Z');
    for (const c of cards) await recordClaim(db, run(c.shortId), L, day2);
    expect(bonuses(events)).toBe(5);
  });

  it('a JEBI-verified creator: every card paid, duplicates included', async () => {
    const cards = Array.from({ length: 6 }, (_, i) => ({ shortId: `ver${i}0000`, params: MINT }));
    const { db, events } = store(cards);
    for (const c of cards) await recordClaim(db, run(c.shortId, { verifiedCreator: true }), L);
    expect(bonuses(events)).toBe(6);
  });
});
