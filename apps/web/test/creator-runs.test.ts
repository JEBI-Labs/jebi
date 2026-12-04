import { describe, expect, it } from 'vitest';
import { getAddress } from 'viem';
import { creatorRuns, decodeCursor, encodeCursor, parseSince, RUNS_PAGE, RUNS_WINDOW_MS, type RunsDeps } from '../src/lib/creator-runs';

const CREATOR = '0x1111111111111111111111111111111111111111';
const OTHER_CREATOR = '0x3333333333333333333333333333333333333333';
const RUNNER = '0x2222222222222222222222222222222222222222';
const NOW = new Date('2026-12-03T10:05:00.000Z');
const at = (sec: number) => new Date(NOW.getTime() - 3_600_000 + sec * 1000);
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;

interface Blink { shortId: string; creator: string; title: string }
interface Claim { txHash: string; shortId: string; executor: string; createdAt: Date }
interface Event { account: string; reason: string; points: number; txHash: string | null; shortId: string; createdAt: Date }

/** In-memory fakes with the same semantics as the Prisma queries in the route. */
function fakeDb(blinks: Blink[], claims: Claim[], events: Event[]): RunsDeps & { calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  const count = (k: string) => { calls[k] = (calls[k] ?? 0) + 1; };
  return {
    calls,
    cardIds: async (variants) => { count('cardIds'); return blinks.filter((b) => variants.includes(b.creator)).map((b) => b.shortId); },
    claims: async ({ ids, notExecutor, from, after, take, desc }) => {
      count('claims');
      const cmp = (a: Claim, b: Claim) => a.createdAt.getTime() - b.createdAt.getTime() || (a.txHash < b.txHash ? -1 : a.txHash > b.txHash ? 1 : 0);
      return claims
        .filter((c) => ids.includes(c.shortId) && c.executor !== notExecutor && c.createdAt >= from)
        .filter((c) => !after || c.createdAt > after.createdAt || (c.createdAt.getTime() === after.createdAt.getTime() && c.txHash > after.txHash))
        .sort((a, b) => (desc ? -cmp(a, b) : cmp(a, b)))
        .slice(0, take);
    },
    creatorEvents: async (account, hashes) => { count('creatorEvents'); return events.filter((e) => e.account === account && e.reason === 'creator_execute' && e.txHash && hashes.includes(e.txHash)); },
    bonusEvents: async (account, ids) => { count('bonusEvents'); return events.filter((e) => e.account === account && e.reason === 'card_create' && ids.includes(e.shortId)); },
    titles: async (ids) => { count('titles'); return blinks.filter((b) => ids.includes(b.shortId)).map(({ shortId, title }) => ({ shortId, title })); },
  };
}

const credit = (txHash: string, shortId: string, createdAt: Date, points = 5): Event =>
  ({ account: CREATOR, reason: 'creator_execute', points, txHash, shortId, createdAt });
const bonus = (shortId: string, createdAt: Date): Event =>
  ({ account: CREATOR, reason: 'card_create', points: 20, txHash: null, shortId, createdAt });

describe('creatorRuns: attribution', () => {
  it('excludes self-runs and matches a checksummed creator', async () => {
    const db = fakeDb(
      [{ shortId: 'aaaa1111', creator: getAddress(CREATOR), title: 'Mint a seed' }],
      [
        { txHash: hash(1), shortId: 'aaaa1111', executor: RUNNER, createdAt: at(1) },
        { txHash: hash(2), shortId: 'aaaa1111', executor: CREATOR, createdAt: at(2) },
      ],
      [credit(hash(1), 'aaaa1111', at(1))],
    );
    const page = await creatorRuns(db, { account: CREATOR, since: at(0), now: NOW });
    expect(page.account).toBe(CREATOR);
    expect(page.now).toBe(NOW.toISOString());
    expect(page.items).toEqual([{ id: hash(1), shortId: 'aaaa1111', title: 'Mint a seed', moi: 5, bonus: 0, createdAt: at(1).toISOString() }]);
  });

  it('ignores cards of other creators and returns nothing for a wallet with no cards', async () => {
    const db = fakeDb(
      [{ shortId: 'bbbb2222', creator: OTHER_CREATOR, title: 'x' }],
      [{ txHash: hash(1), shortId: 'bbbb2222', executor: RUNNER, createdAt: at(1) }],
      [],
    );
    const page = await creatorRuns(db, { account: CREATOR, since: at(0), now: NOW });
    expect(page.items).toEqual([]);
    expect(db.calls.claims).toBeUndefined();
  });

  it('moi and bonus follow the ledger rows', async () => {
    const cards = ['credited', 'firstrun', 'capped', 'legacy', 'unlinked', 'latebonus'].map((id) => ({ shortId: id, creator: CREATOR, title: id }));
    const claims: Claim[] = [
      { txHash: hash(10), shortId: 'credited', executor: RUNNER, createdAt: at(10) },
      { txHash: hash(11), shortId: 'firstrun', executor: RUNNER, createdAt: at(11) },
      { txHash: hash(12), shortId: 'capped', executor: RUNNER, createdAt: at(12) },
      { txHash: hash(13), shortId: 'legacy', executor: RUNNER, createdAt: at(13) },
      { txHash: hash(14), shortId: 'unlinked', executor: RUNNER, createdAt: at(14) },
      // Run 1 before the creator linked X (no credit), run 2 after: the bonus lands on run 2.
      { txHash: hash(15), shortId: 'latebonus', executor: RUNNER, createdAt: at(15) },
      { txHash: hash(16), shortId: 'latebonus', executor: RUNNER, createdAt: at(16) },
    ];
    const events: Event[] = [
      credit(hash(10), 'credited', at(10)),
      credit(hash(11), 'firstrun', at(11)), bonus('firstrun', at(11)),
      // Creator capped to 0 units: no creator_execute row, the bonus is still paid.
      bonus('capped', at(12)),
      credit(hash(13), 'legacy', at(13)),
      credit(hash(16), 'latebonus', at(16)), bonus('latebonus', at(16)),
    ];
    const page = await creatorRuns(fakeDb(cards, claims, events), { account: CREATOR, since: at(0), now: NOW });
    const got = Object.fromEntries(page.items.map((i) => [i.id, [i.moi, i.bonus]]));
    expect(got).toEqual({
      [hash(10)]: [5, 0],
      [hash(11)]: [25, 20],
      [hash(12)]: [20, 20],
      [hash(13)]: [5, 0],
      [hash(14)]: [0, 0],
      [hash(15)]: [0, 0],
      [hash(16)]: [25, 20],
    });
  });

  it('fetches titles for the page only', async () => {
    const cards = Array.from({ length: 5 }, (_, i) => ({ shortId: `card${i}`, creator: CREATOR, title: `T${i}` }));
    const titles: string[][] = [];
    const db = fakeDb(cards, [{ txHash: hash(1), shortId: 'card3', executor: RUNNER, createdAt: at(1) }], []);
    const orig = db.titles;
    db.titles = async (ids) => { titles.push(ids); return orig(ids); };
    const page = await creatorRuns(db, { account: CREATOR, since: at(0), now: NOW });
    expect(titles).toEqual([['card3']]);
    expect(page.items[0].title).toBe('T3');
  });
});

describe('creatorRuns: cursor and window', () => {
  const cards = [{ shortId: 'aaaa1111', creator: CREATOR, title: 'A' }, { shortId: 'bbbb2222', creator: CREATOR, title: 'B' }];

  it('pages ascending with next, and breaks ties on equal createdAt by txHash', async () => {
    // 120 runs, three per second, so many share a createdAt.
    const claims: Claim[] = Array.from({ length: 120 }, (_, i) => ({
      txHash: hash(1000 - i), shortId: i % 2 ? 'aaaa1111' : 'bbbb2222', executor: RUNNER, createdAt: at(Math.floor(i / 3)),
    }));
    const db = fakeDb(cards, claims, []);
    const seen: string[] = [];
    let after: ReturnType<typeof decodeCursor> | undefined;
    let pages = 0;
    for (;;) {
      const page = await creatorRuns(db, { account: CREATOR, since: at(0), after: after ?? undefined, now: NOW });
      pages++;
      expect(page.items.length).toBeLessThanOrEqual(RUNS_PAGE);
      seen.push(...page.items.map((i) => i.id));
      if (!page.next) break;
      after = decodeCursor(page.next);
      expect(after).not.toBeNull();
    }
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(120);
    const order = claims.slice().sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.txHash < b.txHash ? -1 : 1)).map((c) => c.txHash);
    expect(seen).toEqual(order);
  });

  it('without since returns the latest page, ascending, with no next', async () => {
    const claims: Claim[] = Array.from({ length: 70 }, (_, i) => ({ txHash: hash(i + 1), shortId: 'aaaa1111', executor: RUNNER, createdAt: at(i) }));
    const page = await creatorRuns(fakeDb(cards, claims, []), { account: CREATOR, now: NOW });
    expect(page.next).toBeNull();
    expect(page.items).toHaveLength(RUNS_PAGE);
    expect(page.items[0].id).toBe(hash(21));
    expect(page.items.at(-1)!.id).toBe(hash(70));
  });

  it('floors since at now − 30 days', async () => {
    const old = new Date(NOW.getTime() - RUNS_WINDOW_MS - 1000);
    const recent = new Date(NOW.getTime() - RUNS_WINDOW_MS + 1000);
    const claims: Claim[] = [
      { txHash: hash(1), shortId: 'aaaa1111', executor: RUNNER, createdAt: old },
      { txHash: hash(2), shortId: 'aaaa1111', executor: RUNNER, createdAt: recent },
    ];
    let from: Date | undefined;
    const db = fakeDb(cards, claims, []);
    const orig = db.claims;
    db.claims = async (a) => { from = a.from; return orig(a); };
    const page = await creatorRuns(db, { account: CREATOR, since: new Date(0), now: NOW });
    expect(from!.getTime()).toBe(NOW.getTime() - RUNS_WINDOW_MS);
    expect(page.items.map((i) => i.id)).toEqual([hash(2)]);
    const noSince = await creatorRuns(db, { account: CREATOR, now: NOW });
    expect(noSince.items.map((i) => i.id)).toEqual([hash(2)]);
  });

  it('a late commit inside the overlap is returned again on the next poll', async () => {
    const claims: Claim[] = [{ txHash: hash(2), shortId: 'aaaa1111', executor: RUNNER, createdAt: at(100) }];
    const db = fakeDb(cards, claims, []);
    const first = await creatorRuns(db, { account: CREATOR, since: at(0), now: NOW });
    expect(first.items.map((i) => i.id)).toEqual([hash(2)]);
    // A claim stamped 30 s earlier commits after the poll.
    claims.push({ txHash: hash(1), shortId: 'aaaa1111', executor: RUNNER, createdAt: at(70) });
    const second = await creatorRuns(db, { account: CREATOR, since: new Date(at(100).getTime() - 120_000), now: NOW });
    expect(second.items.map((i) => i.id)).toEqual([hash(1), hash(2)]);
  });
});

describe('creatorRuns: limit and bonus matching', () => {
  const cards = [{ shortId: 'aaaa1111', creator: CREATOR, title: 'A' }];
  it('honours a smaller limit for paging and for the latest page, and clamps above 50', async () => {
    const claims: Claim[] = Array.from({ length: 25 }, (_, i) => ({ txHash: hash(i + 1), shortId: 'aaaa1111', executor: RUNNER, createdAt: at(i) }));
    const db = fakeDb(cards, claims, []);
    const p1 = await creatorRuns(db, { account: CREATOR, since: at(0), now: NOW, limit: 10 });
    expect(p1.items).toHaveLength(10);
    expect(p1.next).not.toBeNull();
    const p2 = await creatorRuns(db, { account: CREATOR, since: at(0), after: decodeCursor(p1.next!)!, now: NOW, limit: 10 });
    expect(p2.items[0].id).toBe(hash(11));
    const latest = await creatorRuns(db, { account: CREATOR, now: NOW, limit: 3 });
    expect(latest.items.map((i) => i.id)).toEqual([hash(23), hash(24), hash(25)]);
    expect((await creatorRuns(db, { account: CREATOR, since: at(0), now: NOW, limit: 500 })).items).toHaveLength(25);
  });

  it('pays the bonus to one run only, even when two claims share its millisecond', async () => {
    const claims: Claim[] = [
      { txHash: hash(1), shortId: 'aaaa1111', executor: RUNNER, createdAt: at(5) },
      { txHash: hash(2), shortId: 'aaaa1111', executor: OTHER_CREATOR, createdAt: at(5) },
    ];
    const page = await creatorRuns(fakeDb(cards, claims, [credit(hash(1), 'aaaa1111', at(5)), bonus('aaaa1111', at(5))]), { account: CREATOR, since: at(0), now: NOW });
    expect(page.items.map((i) => i.bonus)).toEqual([20, 0]);
  });
});

describe('GET /api/points/runs validation (no database reached)', () => {
  it('refuses a bad account, limit, since or after with 400', async () => {
    process.env.JEBI_RATE_LIMIT = 'false';
    const { GET } = await import('../src/app/api/points/runs/route');
    const { NextRequest } = await import('next/server');
    const call = async (qs: string) => {
      const res = await GET(new NextRequest(`http://localhost/api/points/runs?${qs}`));
      return { status: res.status, body: await res.json(), cors: res.headers.get('access-control-allow-origin') };
    };
    expect(await call('account=nope')).toEqual({ status: 400, body: { error: 'invalid account' }, cors: '*' });
    expect((await call(`account=${CREATOR}&limit=abc`)).body.error).toBe('invalid limit');
    expect((await call(`account=${CREATOR}&since=yesterday`)).body.error).toBe('invalid since');
    expect((await call(`account=${CREATOR}&after=zz!`)).body.error).toBe('invalid after');
  });
});

describe('cursor codec and since', () => {
  it('round-trips and rejects junk', () => {
    const c = { createdAt: at(5), txHash: hash(9) };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(decodeCursor('nope!')).toBeNull();
    expect(decodeCursor(Buffer.from('12.0xabc').toString('base64url'))).toBeNull();
  });
  it('parses ISO times only', () => {
    expect(parseSince('2026-12-03T10:00:00.000Z')?.toISOString()).toBe('2026-12-03T10:00:00.000Z');
    expect(parseSince('2026-12-03')).toBeNull();
    expect(parseSince('yesterday')).toBeNull();
  });
});
