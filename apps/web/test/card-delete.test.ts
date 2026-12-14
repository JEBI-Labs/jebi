/**
 * Creator card deletion: the DeleteCard signature (@jebi/core cardDeleteTypedData, lib/cards.ts
 * verifyCardDeleteSignature), the soft delete with its bonus withdrawal (lib/card-delete.ts),
 * DELETE /api/blinks/{shortId}, and deleted cards leaving the creator's dashboard rows.
 */
import { describe, it, expect } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import { cardDeleteTypedData, POINT_REASONS, SEED_BLOCKS } from '@jebi/core';
import { verifyCardDeleteSignature } from '../src/lib/cards';
import { deleteCard } from '../src/lib/card-delete';
import { aggregate, creatorCards, creatorEarnings, type StatsCard } from '../src/lib/stats';

const creator = privateKeyToAccount('0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba');
const stranger = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const NOW = 1_800_000_000;

const sign = (who: typeof creator, shortId: string, issuedAt = NOW, as = creator.address) =>
  who.signTypedData(cardDeleteTypedData({ shortId, creator: as, issuedAt }));

describe('verifyCardDeleteSignature', () => {
  it('accepts the creator\'s signature for this card, whatever the address case', async () => {
    const sig = await sign(creator, 'abcd1234');
    expect(await verifyCardDeleteSignature({ shortId: 'abcd1234', creator: creator.address.toLowerCase(), issuedAt: NOW }, sig, NOW)).toBeNull();
  });

  it('refuses another wallet, another card, and an old signature', async () => {
    const theirs = await sign(stranger, 'abcd1234');
    expect(await verifyCardDeleteSignature({ shortId: 'abcd1234', creator: creator.address, issuedAt: NOW }, theirs, NOW)).toMatch(/only the card's creator/);
    const other = await sign(creator, 'zzzz9999');
    expect(await verifyCardDeleteSignature({ shortId: 'abcd1234', creator: creator.address, issuedAt: NOW }, other, NOW)).toMatch(/only the card's creator/);
    const old = await sign(creator, 'abcd1234', NOW - 3600);
    expect(await verifyCardDeleteSignature({ shortId: 'abcd1234', creator: creator.address, issuedAt: NOW - 3600 }, old, NOW)).toMatch(/expired/);
  });

  it('a publish signature cannot be replayed as a delete (different typed data)', async () => {
    const typed = cardDeleteTypedData({ shortId: 'abcd1234', creator: creator.address, issuedAt: NOW });
    expect(typed.primaryType).toBe('DeleteCard');
    expect(typed.message.notice).toMatch(/delete/i);
  });
});

/** In-memory Blink and PointEvent rows for deleteCard. */
function fakeDb(card: { shortId: string; deletedAt: Date | null } | null, bonus: { id: string; points: number } | null) {
  const state = { card, bonus };
  const tx = {
    blink: {
      findUnique: async ({ where }: { where: { shortId: string } }) =>
        state.card && state.card.shortId === where.shortId ? { id: 'b1', deletedAt: state.card.deletedAt } : null,
      updateMany: async ({ data }: { data: { deletedAt: Date } }) => {
        if (!state.card || state.card.deletedAt) return { count: 0 };
        state.card.deletedAt = data.deletedAt;
        return { count: 1 };
      },
    },
    pointEvent: {
      findFirst: async ({ where }: { where: { shortId: string; reason: string } }) =>
        where.reason === POINT_REASONS.cardCreate && state.bonus ? { ...state.bonus } : null,
      update: async ({ data }: { data: { points: number } }) => { state.bonus!.points = data.points; return state.bonus; },
    },
  };
  const db = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) };
  return { db: db as unknown as Parameters<typeof deleteCard>[0], state };
}

describe('deleteCard', () => {
  it('hides the card and withdraws a paid creation bonus (kept at 0 points)', async () => {
    const { db, state } = fakeDb({ shortId: 'abcd1234', deletedAt: null }, { id: 'e1', points: 20 });
    const at = new Date('2026-12-14T00:00:00Z');
    expect(await deleteCard(db, 'abcd1234', at)).toEqual({ status: 'deleted', bonusWithdrawn: 20 });
    expect(state.card!.deletedAt).toEqual(at);
    expect(state.bonus).toEqual({ id: 'e1', points: 0 });
  });

  it('a card whose bonus was never paid: deleted, nothing withdrawn', async () => {
    const { db } = fakeDb({ shortId: 'abcd1234', deletedAt: null }, null);
    expect(await deleteCard(db, 'abcd1234')).toEqual({ status: 'deleted', bonusWithdrawn: 0 });
  });

  it('twice: the second is "already" and changes nothing', async () => {
    const first = new Date('2026-12-01T00:00:00Z');
    const { db, state } = fakeDb({ shortId: 'abcd1234', deletedAt: first }, { id: 'e1', points: 0 });
    expect(await deleteCard(db, 'abcd1234')).toEqual({ status: 'already' });
    expect(state.card!.deletedAt).toEqual(first);
  });

  it('unknown card: missing', async () => {
    const { db } = fakeDb(null, null);
    expect(await deleteCard(db, 'nope0000')).toEqual({ status: 'missing' });
  });
});

describe('creator dashboard rows', () => {
  it('a deleted card is not listed; the creator\'s other cards are', () => {
    const me = creator.address.toLowerCase();
    const card = (shortId: string, deleted?: boolean): StatsCard => ({
      shortId, title: shortId, creator: me, createdAt: 1, cardId: `0x${'00'.repeat(32)}`, stages: [{ blockId: SEED_BLOCKS[0].id, chainId: 91342 }],
      ...(deleted ? { deleted: true } : {}),
    });
    const cards = [card('keep0001'), card('gone0001', true)];
    const agg = aggregate({ blocks: SEED_BLOCKS, routerRuns: [], ledgerRuns: [], cards, now: 10, assetMeta: () => ({ symbol: 'x', decimals: 0 }), creatorShareBps: 7000, routerChainId: 91342 });
    const out = creatorCards({ account: me, agg, cards, earnings: creatorEarnings(me, [], cards, () => ({ symbol: 'x', decimals: 0 }), 7000), moi: [], now: 10 });
    expect(out.cards.map((c) => c.shortId)).toEqual(['keep0001']);
    expect(out.totals.cards).toBe(1);
  });
});

