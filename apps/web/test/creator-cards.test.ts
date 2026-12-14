/**
 * The creator dashboard: creatorCards (lib/stats.ts) over fixed runs, and
 * GET /api/stats/creators/{account}/cards with the snapshot and the database mocked.
 */
import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { KNOWN_TOKEN_SYMBOLS, SEED_BLOCKS, blockRegistry } from '@jebi/core';
import {
  DAY_MS, aggregate, cardIdOfShortId, cardRuns, creatorCards, creatorEarnings, seedAssetMeta,
  type LedgerRun, type RouterRun, type StatsCard,
} from '../src/lib/stats';

const USER = '0x1111111111111111111111111111111111111111';
const CREATOR = '0x2222222222222222222222222222222222222222';
const RECIPIENT = '0x3333333333333333333333333333333333333333';
const OTHER = '0x4444444444444444444444444444444444444444';
const TX = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as `0x${string}`;
const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);
const HOUR = 3_600_000;

const card = (shortId: string, blockId: string, createdAgo: number, creator = CREATOR): StatsCard => ({
  shortId, title: `Card ${shortId}`, creator, createdAt: NOW - createdAgo, cardId: cardIdOfShortId(shortId),
  stages: [{ blockId, chainId: blockRegistry.get(blockId)!.chainId }],
});

const pay = (tx: number, shortId: string, sender: string, at: number, cut: bigint, creator = CREATOR): RouterRun => ({
  kind: 'pay', txHash: TX(tx), logIndex: 0, blockNumber: tx, at, sender, target: RECIPIENT, creator, cardId: cardIdOfShortId(shortId),
  selector: null, asset: 'eth', spent: cut * 100n, fee: cut * 2n, creatorCut: cut, ethSpent: 0n, ethFee: 0n,
});

const ledger = (tx: number, shortId: string, executor: string, at: number): LedgerRun => ({
  txHash: TX(tx), shortId, executor, chainId: blockRegistry.get('giwa.dojang.verify')!.chainId, at, stage: null,
});

const cards = [
  card('tip1', 'jebi.eth.transfer', 20 * DAY_MS),
  card('verify', 'giwa.dojang.verify', 10 * DAY_MS),
  card('empty', 'giwa.dojang.verify', 1 * DAY_MS),
  card('empty2', 'jebi.eth.transfer', 5 * DAY_MS),
  card('theirs', 'jebi.eth.transfer', 2 * DAY_MS, OTHER),
];
const routerRuns = [
  pay(1, 'tip1', USER, NOW - HOUR, 7n),
  pay(2, 'tip1', OTHER, NOW - 3 * DAY_MS, 14n),
  pay(3, 'tip1', CREATOR, NOW - 10 * DAY_MS, 0n), // the creator running their own card
  pay(4, 'theirs', USER, NOW - HOUR, 5n, OTHER),
];
const ledgerRuns = [
  ledger(1, 'tip1', USER, NOW - HOUR), // same transaction as router run 1: counted once
  ledger(10, 'verify', USER, NOW - 2 * DAY_MS),
  ledger(11, 'verify', CREATOR, NOW - 30 * DAY_MS),
];
const meta = seedAssetMeta(SEED_BLOCKS, KNOWN_TOKEN_SYMBOLS);
const assetMeta = (a: string) => meta.get(a) ?? { symbol: 'tokens', decimals: 0 };
const agg = aggregate({ blocks: SEED_BLOCKS, routerRuns, ledgerRuns, cards, now: NOW, assetMeta, creatorShareBps: 7000, routerChainId: 91342 });
const earnings = creatorEarnings(CREATOR, routerRuns, cards, assetMeta, 7000);
const moi = [{ shortId: 'tip1', points: 25 }, { shortId: 'verify', points: 5 }, { shortId: null, points: 3 }];

describe('creatorCards', () => {
  const out = creatorCards({ account: CREATOR.toUpperCase().replace('0X', '0x'), agg, cards, earnings, moi, now: NOW });

  it('lists only the account\'s cards, by runs then newest, zero-run cards included', () => {
    expect(out.account).toBe(CREATOR);
    expect(out.cards.map((c) => c.shortId)).toEqual(['tip1', 'verify', 'empty', 'empty2']);
    expect(out.cards.find((c) => c.shortId === 'empty')).toMatchObject({ runs: 0, last7d: 0, runners: 0, lastRunAt: null, moi: 0, earned: [] });
  });

  it('each row carries its card\'s picture, for any number of cards', () => {
    const withIcons = cards.map((c) => ({ ...c, icon: `https://jebi.app/img/cards/${c.shortId}.jpg` }));
    const rows = creatorCards({ account: CREATOR, agg, cards: withIcons, earnings, moi, now: NOW }).cards;
    for (const r of rows) expect(r.icon).toBe(`https://jebi.app/img/cards/${r.shortId}.jpg`);
    expect(out.cards.every((r) => r.icon === undefined)).toBe(true);
  });

  it('per card runs equal the unified count (cardRuns) for the same inputs', () => {
    const unified = cardRuns(agg);
    for (const c of out.cards) expect(c.runs).toBe(unified.get(c.shortId) ?? 0);
    // Router runs 1–3; the ledger row sharing run 1's transaction is not counted again.
    expect(out.cards[0]).toMatchObject({ shortId: 'tip1', runs: 3, last7d: 2, runners: 2, lastRunAt: new Date(NOW - HOUR).toISOString(), moi: 25 });
    expect(out.cards[1]).toMatchObject({ shortId: 'verify', runs: 2, last7d: 1, runners: 1, lastRunAt: new Date(NOW - 2 * DAY_MS).toISOString(), moi: 5 });
  });

  it('the creator\'s own run counts as a run, not as a runner', () => {
    const tip = out.cards[0];
    expect(tip.runs).toBe(3);
    expect(tip.runners).toBe(2);
  });

  it('earned per card is the creator share of its router runs', () => {
    expect(out.cards[0].earned).toEqual([{ asset: 'eth', symbol: 'ETH', decimals: 18, amount: '21' }]);
    expect(out.cards[1].earned).toEqual([]);
  });

  it('totals', () => {
    expect(out.totals).toEqual({
      cards: 4, runs: 5, last7d: 3, runners: 2, moi: 33,
      earned: [{ asset: 'eth', symbol: 'ETH', decimals: 18, amount: '21' }],
    });
  });

  it('trend: runs per UTC day over 14 days, older runs left out', () => {
    expect(out.trend.counts).toHaveLength(14);
    expect(out.trend.start).toBe('2026-11-16');
    expect(out.trend.counts.reduce((a, b) => a + b, 0)).toBe(4);
    expect(out.trend.counts[13]).toBe(1);
    expect(out.trend.counts[13 - 3]).toBe(1);
    expect(out.trend.counts[13 - 2]).toBe(1);
    expect(out.trend.counts[13 - 10]).toBe(1);
  });

  it('an account with no cards gets zeros and an empty list', () => {
    const none = creatorCards({ account: RECIPIENT, agg, cards, earnings: creatorEarnings(RECIPIENT, routerRuns, cards, assetMeta, 7000), moi: [], now: NOW });
    expect(none.cards).toEqual([]);
    expect(none.totals).toEqual({ cards: 0, runs: 0, last7d: 0, runners: 0, moi: 0, earned: [] });
    expect(none.trend.counts.every((c) => c === 0)).toBe(true);
  });
});

// ---- the route ---------------------------------------------------------------------------------
const groupBy = vi.fn(async () => [{ shortId: 'tip1', _sum: { points: 25 } }, { shortId: null, _sum: { points: 3 } }]);
vi.mock('@/lib/db', () => ({ prisma: { pointEvent: { groupBy } } }));
vi.mock('@/lib/onchain-registry', () => ({ registryRecords: async () => undefined }));
vi.mock('@/lib/stats-source', () => ({
  statsSnapshot: async () => ({ agg, routerRuns, cards, assetMeta, creatorShareBps: 7000, builtAt: NOW, router: { readAt: NOW } }),
  sourceOf: () => ({ asOf: new Date(NOW).toISOString(), stale: false }),
}));
process.env.JEBI_RATE_LIMIT = 'false';
const { GET } = await import('../src/app/api/stats/creators/[account]/cards/route');
const get = (account: string) =>
  GET(new NextRequest(`http://localhost:3000/api/stats/creators/${account}/cards`), { params: Promise.resolve({ account }) });

describe('GET /api/stats/creators/{account}/cards', () => {
  it('400 on an invalid account', async () => {
    const res = await get('0x1234');
    expect(res.status).toBe(400);
    expect(groupBy).not.toHaveBeenCalled();
  });

  it('answers the creator\'s cards with source, totals, trend and rows', async () => {
    const res = await get(CREATOR);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toMatch(/public, max-age=10/);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['account', 'cards', 'source', 'totals', 'trend']);
    expect(body.source.asOf).toBe(new Date(NOW).toISOString());
    expect(body.account).toBe(CREATOR);
    expect(Object.keys(body.totals).sort()).toEqual(['cards', 'earned', 'last7d', 'moi', 'runners', 'runs']);
    expect(body.totals.moi).toBe(28);
    expect(body.trend.counts).toHaveLength(14);
    expect(body.cards[0]).toEqual({
      shortId: 'tip1', title: 'Card tip1', createdAt: new Date(NOW - 20 * DAY_MS).toISOString(), runs: 3, last7d: expect.any(Number), runners: 2,
      lastRunAt: new Date(NOW - HOUR).toISOString(), moi: 25, earned: [{ asset: 'eth', symbol: 'ETH', decimals: 18, amount: '21' }],
    });
    expect(groupBy).toHaveBeenCalledWith({
      by: ['shortId'],
      where: { account: CREATOR, reason: { in: ['creator_execute', 'card_create'] } },
      _sum: { points: true },
    });
  });
});

describe('creatorCards earned amounts', () => {
  it('drops zero entries, so a card with no creator cut shows none', async () => {
    const { creatorCards } = await import('../src/lib/stats');
    const out = creatorCards({
      account: '0xaa', now: Date.now(), moi: [],
      agg: { cardActivity: new Map() },
      cards: [{ shortId: 'zero0001', title: 'Zero', creator: '0xaa', createdAt: 0, cardId: '0x00', stages: [] }],
      earnings: {
        earned: [{ asset: 'eth', symbol: 'ETH', decimals: 18, amount: '0' }, { asset: '0xweth', symbol: 'WETH', decimals: 18, amount: '5' }],
        cards: [{ shortId: 'zero0001', title: 'Zero', runs: 1, earned: [{ asset: 'eth', symbol: 'ETH', decimals: 18, amount: '0' }] }],
      },
    });
    expect(out.cards[0].earned).toEqual([]);
    expect(out.totals.earned.map((e) => e.symbol)).toEqual(['WETH']);
  });
});
