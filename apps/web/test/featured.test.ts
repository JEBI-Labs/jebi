/**
 * The home page hero's cards: JEBI_FEATURED_CARDS / _CREATORS / _EXCLUDE (lib/config.ts),
 * lib/featured.ts, cardRuns (lib/stats.ts), and GET /api/cards?featured=1 next to the unchanged
 * default listing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { loadConfig, type FeaturedConfig } from '../src/lib/config';
import { heroRows, inListedOrder, memo, rankedCandidates, type FeaturedDb, type FeaturedRow } from '../src/lib/featured';
import { cardRuns } from '../src/lib/stats';

const OFFICIAL = '0x18c9bC617aE03be5D877e49598c1485AE28EaC18';
const STRANGER = '0x5555555555555555555555555555555555555555';
const MINT = JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {} }] });
const BROKEN = JSON.stringify({ stages: [{ blockId: 'no.such.block', params: {} }] });

let seq = 0;
const row = (shortId: string, creator: string, day: number, params = MINT): FeaturedRow => ({
  id: `c${String(++seq).padStart(3, '0')}`, shortId, template: 'chain', creator, title: shortId, description: 'd',
  icon: 'https://jebi.app/card-icon.png', params, createdAt: new Date(Date.UTC(2026, 10, day)),
});

type Where = { OR?: Where[]; shortId?: { in?: string[]; notIn?: string[] }; creator?: { in?: string[]; notIn?: string[] }; deletedAt?: null };
const matches = (r: FeaturedRow & { deletedAt?: Date | null }, w: Where): boolean =>
  (w.deletedAt !== null || !r.deletedAt) &&
  (!w.OR || w.OR.some((x) => matches(r, x))) &&
  (!w.shortId?.in || w.shortId.in.includes(r.shortId)) && (!w.shortId?.notIn || !w.shortId.notIn.includes(r.shortId)) &&
  (!w.creator?.in || w.creator.in.includes(r.creator)) && (!w.creator?.notIn || !w.creator.notIn.includes(r.creator));

/** An in-memory blink table answering the queries heroRows and the default listing make. */
function fakeDb(rows: FeaturedRow[]) {
  const calls: { where?: Where; orderBy?: unknown; take?: number }[] = [];
  const db = {
    blink: {
      async findMany(args: { where?: Where & { AND?: Where[] }; orderBy?: unknown; take?: number; cursor?: unknown }) {
        calls.push(args);
        const w = args.where ?? {};
        let out = rows.filter((r) => matches(r, w) && (w.AND ?? []).every((x) => matches(r, x)));
        if (args.orderBy) out = [...out].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
        return args.take ? out.slice(0, args.take) : out;
      },
    },
    pointClaim: { groupBy: async () => [] as { shortId: string; _count: { _all: number } }[] },
  };
  return { db, calls };
}

const cfg = (cards: string[] = [], creators: string[] = [], exclude: string[] = []): FeaturedConfig =>
  ({ cards, creators: creators.map((c) => c.toLowerCase()), exclude });
const ids = (rows: { shortId: string }[]) => rows.map((r) => r.shortId);

describe('JEBI_FEATURED_* configuration', () => {
  it('reads ordered ids, creators and exclusions, lowercased and deduplicated', () => {
    const c = loadConfig({ JEBI_FEATURED_CARDS: ' abc12345, DEF67890 abc12345,,', JEBI_FEATURED_CREATORS: OFFICIAL, JEBI_FEATURED_EXCLUDE: 'zzz99999' });
    expect(c.featured).toEqual({ cards: ['abc12345', 'def67890'], creators: [OFFICIAL.toLowerCase()], exclude: ['zzz99999'] });
    expect(c.problems).toEqual([]);
  });
  it('skips malformed entries with a config problem, never throws', () => {
    const c = loadConfig({ JEBI_FEATURED_CARDS: 'abc12345,https://jebi.app/b/x,a b!,zz', JEBI_FEATURED_CREATORS: `0x1234,${OFFICIAL}`, JEBI_FEATURED_EXCLUDE: 'no/pe' });
    expect(c.featured).toEqual({ cards: ['abc12345'], creators: [OFFICIAL.toLowerCase()], exclude: [] });
    expect(c.problems.filter((p) => p.feature === 'featured')).toHaveLength(6);
  });
  it('is empty when unset', () => {
    expect(loadConfig({}).featured).toEqual({ cards: [], creators: [], exclude: [] });
  });
});

describe('cardRuns (the dashboard\'s per-card count)', () => {
  it('sums a card\'s runs over the blocks it uses and drops cards without a run', () => {
    const allCards = new Map([
      ['giwa.weth.wrap', [{ shortId: 'a', title: '', runs: 2, createdAt: '' }, { shortId: 'b', title: '', runs: 0, createdAt: '' }]],
      ['ammora.swap.buy', [{ shortId: 'a', title: '', runs: 3, createdAt: '' }, { shortId: 'c', title: '', runs: 1, createdAt: '' }]],
    ]);
    expect(cardRuns({ allCards })).toEqual(new Map([['a', 5], ['c', 1]]));
  });
});

describe('rankedCandidates', () => {
  it('takes the most-run ids plus everything tied with the last one', () => {
    const runs = new Map([['a', 9], ['b', 5], ['c', 5], ['d', 5], ['e', 1], ['x', 7]]);
    expect(rankedCandidates(runs, (id) => id === 'x', 1, 1)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('heroRows', () => {
  const O = OFFICIAL.toLowerCase();
  const rows = [
    row('newest01', STRANGER, 25), row('quiet001', STRANGER, 24),
    row('offic001', O, 10), row('offic002', OFFICIAL, 12), // stored with either spelling
    row('listed01', STRANGER, 1), row('listed02', O, 2), row('listed03', O, 3),
    row('top00001', STRANGER, 5), row('tieold01', STRANGER, 6), row('tienew01', STRANGER, 8), row('broken01', STRANGER, 20, BROKEN),
  ];
  const runs = new Map([['top00001', 9], ['tieold01', 4], ['tienew01', 4], ['broken01', 50], ['offic001', 99], ['listed01', 3]]);
  const usable = (r: FeaturedRow) => r.params !== BROKEN;

  it('official wallet first: listed ids in order (unknown skipped), then its other cards newest first', async () => {
    const { db } = fakeDb(rows);
    const r = await heroRows(db as FeaturedDb, cfg(['listed03', 'gone0001', 'listed01', 'listed02'], [OFFICIAL]), runs, 5, usable);
    expect(ids(r)).toEqual(['listed03', 'listed01', 'listed02', 'offic002', 'offic001']);
  });

  it('then other cards by runs (ties newest first), then the newest without runs; no duplicates', async () => {
    const { db } = fakeDb(rows);
    const r = await heroRows(db as FeaturedDb, cfg(['listed02'], [OFFICIAL]), runs, 12, usable);
    expect(ids(r)).toEqual([
      'listed02', 'offic002', 'offic001', 'listed03', // official (offic001's 99 runs do not move it)
      'top00001', 'tienew01', 'tieold01', 'listed01', // by runs; broken01 never
      'newest01', 'quiet001', // fill
    ]);
    expect(new Set(ids(r)).size).toBe(r.length);
  });

  it('the exclude list applies to both groups', async () => {
    const { db } = fakeDb(rows);
    const r = await heroRows(db as FeaturedDb, cfg(['listed02'], [OFFICIAL], ['listed02', 'offic002', 'top00001', 'newest01']), runs, 12, usable);
    expect(ids(r)).toEqual(['offic001', 'listed03', 'tienew01', 'tieold01', 'listed01', 'quiet001']);
  });

  it('a deleted card is never shown: not listed, not by runs, not as fill', async () => {
    const gone = (r: FeaturedRow) => ({ ...r, deletedAt: new Date() });
    const { db } = fakeDb(rows.map((r) => (['listed03', 'top00001', 'newest01'].includes(r.shortId) ? gone(r) : r)));
    const r = await heroRows(db as FeaturedDb, cfg(['listed03', 'listed02'], [OFFICIAL]), runs, 12, usable);
    expect(ids(r)).not.toContain('listed03');
    expect(ids(r)).not.toContain('top00001');
    expect(ids(r)).not.toContain('newest01');
    expect(ids(r)).toContain('quiet001');
  });

  it('nothing configured: every slot by runs, then the newest', async () => {
    const { db } = fakeDb(rows);
    const r = await heroRows(db as FeaturedDb, cfg(), runs, 7, usable);
    expect(ids(r)).toEqual(['offic001', 'top00001', 'tienew01', 'tieold01', 'listed01', 'newest01', 'quiet001']);
  });

  it('no runs at all and nothing configured: today\'s newest-first list', async () => {
    const { db } = fakeDb(rows);
    expect(ids(await heroRows(db as FeaturedDb, cfg(), new Map(), 3))).toEqual(['newest01', 'quiet001', 'broken01']);
  });

  it('honours the limit inside the official group', async () => {
    const { db, calls } = fakeDb(rows);
    expect(ids(await heroRows(db as FeaturedDb, cfg(['listed03', 'listed01'], [OFFICIAL]), runs, 2, usable))).toEqual(['listed03', 'listed01']);
    expect(calls).toHaveLength(1);
  });

  it('inListedOrder', () => {
    expect(ids(inListedOrder([{ shortId: 'b' }, { shortId: 'a' }], ['a', 'x', 'b']))).toEqual(['a', 'b']);
  });
});

describe('memo', () => {
  it('serves one load per key within the TTL and retries after a failure', async () => {
    let t = 0;
    const m = memo<number>(1000, () => t);
    let n = 0;
    expect(await m.get('k', async () => ++n)).toBe(1);
    expect(await m.get('k', async () => ++n)).toBe(1);
    t = 1000;
    expect(await m.get('k', async () => ++n)).toBe(2);
    await expect(m.get('f', async () => { throw new Error('x'); })).rejects.toThrow();
    expect(await m.get('f', async () => 7)).toBe(7);
  });
});

// ---- the route ---------------------------------------------------------------------------------
const table = [
  row('newest01', STRANGER, 20), row('older001', STRANGER, 5), row('runs0001', STRANGER, 4),
  row('listed01', OFFICIAL.toLowerCase(), 1), row('listed02', OFFICIAL.toLowerCase(), 2),
  row('broken01', OFFICIAL.toLowerCase(), 3, BROKEN),
];
const state = fakeDb(table);
const stats = { allCards: new Map([['jebi.nft.mint', [{ shortId: 'runs0001', title: '', runs: 3, createdAt: '' }]]]) };
vi.mock('@/lib/db', () => ({ prisma: state.db }));
vi.mock('@/lib/onchain-registry', () => ({ registryRecords: async () => undefined }));
vi.mock('@/lib/stats-source', () => ({ statsSnapshotWithin: async () => ({ agg: stats }) }));
process.env.JEBI_RATE_LIMIT = 'false';
const { GET } = await import('../src/app/api/cards/route');
const { CONFIG } = await import('../src/lib/server-config');
const { heroCache } = await import('../src/lib/featured');
const get = async (qs: string) => {
  const res = await GET(new NextRequest(`http://localhost:3000/api/cards?${qs}`));
  return { res, body: await res.json() as Record<string, unknown> & { items: { shortId: string; stages: unknown[]; executions: number }[]; nextCursor: string | null } };
};

describe('GET /api/cards', () => {
  beforeEach(() => { state.calls.length = 0; heroCache.clear(); CONFIG.featured = cfg(); });

  it('default listing unchanged: newest first, paged, featured config ignored', async () => {
    CONFIG.featured = cfg(['listed01'], [OFFICIAL]);
    const { body, res } = await get('limit=2');
    expect(ids(body.items)).toEqual(['newest01', 'older001']);
    expect(body.nextCursor).toBe('older001');
    expect(Object.keys(body).sort()).toEqual(['items', 'nextCursor']);
    expect(res.headers.get('cache-control')).toBeNull();
    expect(state.calls[0]).toMatchObject({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 3 });
  });

  it('one run count on every list: the dashboard\'s, in the default listing and in the hero', async () => {
    const runsOf = (items: { shortId: string; executions: number }[]) => Object.fromEntries(items.map((i) => [i.shortId, i.executions]));
    const list = runsOf((await get('limit=20')).body.items);
    const hero = runsOf((await get('featured=1&limit=12')).body.items);
    expect(list.runs0001).toBe(3);
    expect(hero.runs0001).toBe(3);
    expect(list.newest01).toBe(0);
    for (const id of Object.keys(hero)) expect(hero[id]).toBe(list[id]);
  });

  it('featured=1: official first, then by runs, then newest; broken skipped; same item shape', async () => {
    CONFIG.featured = cfg(['listed02', 'gone0001'], [OFFICIAL]);
    const { body, res } = await get('featured=1&limit=12');
    expect(ids(body.items)).toEqual(['listed02', 'listed01', 'runs0001', 'newest01', 'older001']);
    expect(body.items[0].stages.length).toBeGreaterThan(0);
    expect(Object.keys(body).sort()).toEqual(['items', 'nextCursor']);
    expect(body.nextCursor).toBeNull();
    expect(res.headers.get('cache-control')).toMatch(/public, max-age=30/);
  });

  it('featured=1 is built once per minute (a second request reads no table)', async () => {
    await get('featured=1&limit=12');
    const n = state.calls.length;
    await get('featured=1&limit=12');
    expect(state.calls.length).toBe(n);
  });

  it('featured=1 still validates limit', async () => {
    expect((await get('featured=1&limit=x')).res.status).toBe(400);
  });
});
