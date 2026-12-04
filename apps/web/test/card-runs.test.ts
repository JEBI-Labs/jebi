import { beforeEach, describe, expect, it, vi } from 'vitest';

const snapshot = { value: null as null | { agg: { allCards: Map<string, { shortId: string; runs: number }[]> } } };
const ledger = [{ shortId: 'aaaa1111', _count: { _all: 2 } }, { shortId: 'bbbb2222', _count: { _all: 1 } }];
const groupBy = vi.fn(async () => ledger);
vi.mock('@/lib/stats-source', () => ({ statsSnapshotWithin: async () => snapshot.value }));
vi.mock('../src/lib/stats-source', () => ({ statsSnapshotWithin: async () => snapshot.value }));
vi.mock('../src/lib/db', () => ({ prisma: { pointClaim: { groupBy } } }));
const { cardRunCount, cardRunCounts } = await import('../src/lib/card-runs');

describe('card run counts', () => {
  beforeEach(() => { groupBy.mockClear(); snapshot.value = null; });

  it('are the dashboard\'s: a card\'s runs summed over the blocks it uses, without reading the ledger', async () => {
    snapshot.value = { agg: { allCards: new Map([
      ['jebi.nft.mint', [{ shortId: 'aaaa1111', runs: 5 }, { shortId: 'cccc3333', runs: 0 }]],
      ['giwa.weth.deposit', [{ shortId: 'aaaa1111', runs: 2 }]],
    ]) } };
    expect(Object.fromEntries(await cardRunCounts())).toEqual({ aaaa1111: 7 });
    expect(await cardRunCount('aaaa1111')).toBe(7);
    expect(await cardRunCount('cccc3333')).toBe(0);
    expect(await cardRunCount('nobody00')).toBe(0);
    expect(groupBy).not.toHaveBeenCalled();
  });

  it('fall back to the verified ledger only when there is no snapshot at all', async () => {
    expect(Object.fromEntries(await cardRunCounts())).toEqual({ aaaa1111: 2, bbbb2222: 1 });
    expect(groupBy).toHaveBeenCalledTimes(1);
  });
});
