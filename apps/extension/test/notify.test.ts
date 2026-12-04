import { describe, expect, it } from 'vitest';
import {
  applyPage, badgeState, badgeText, due, emptyState, freshAccount, isPopup, isXTopFrame, markAllRead, MAX_ITEMS, nextDelay,
  OVERLAP_MS, pollAccount, readState, runsPath, sinceFor, switchAccount, validateRuns, wantsPinHint,
  type AccountState, type FetchResult, type NotifyState, type RunItem, type RunsPage,
} from '../utils/notify';

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const C = '0xcccccccccccccccccccccccccccccccccccccccc';
const D = '0xdddddddddddddddddddddddddddddddddddddddd';
const T0 = Date.parse('2026-12-03T10:00:00.000Z');
const iso = (sec: number) => new Date(T0 + sec * 1000).toISOString();
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const run = (n: number, sec: number, moi = 5): RunItem => ({ id: hash(n), shortId: 'aaaa1111', title: `Card ${n}`, moi, bonus: 0, createdAt: iso(sec) });
const page = (items: RunItem[], nowSec: number, next: string | null = null): RunsPage => ({ account: A, now: iso(nowSec), next, items });

/** A fake /api/points/runs over an in-memory claim list, with the server's semantics. */
function fakeServer(rows: RunItem[], pageSize = 50) {
  const requests: string[] = [];
  const fetchRuns = async (path: string): Promise<FetchResult> => {
    requests.push(path);
    const q = new URL(`http://x${path}`).searchParams;
    const sorted = rows.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    let out: RunItem[];
    let next: string | null = null;
    if (q.get('after')) {
      const [at, id] = atob(q.get('after')!).split('|');
      const rest = sorted.filter((r) => r.createdAt > at || (r.createdAt === at && r.id > id));
      out = rest.slice(0, pageSize);
      if (rest.length > pageSize) next = btoa(`${out.at(-1)!.createdAt}|${out.at(-1)!.id}`);
    } else if (q.get('since')) {
      const rest = sorted.filter((r) => r.createdAt >= q.get('since')!);
      out = rest.slice(0, pageSize);
      if (rest.length > pageSize) next = btoa(`${out.at(-1)!.createdAt}|${out.at(-1)!.id}`);
    } else {
      out = sorted.slice(-pageSize);
    }
    return { status: 200, body: { account: A, now: iso(10_000), next, items: out }, retryAfter: null };
  };
  return { fetchRuns, requests };
}

const clock = (sec: number) => () => T0 + sec * 1000;
const half = () => 0.5;

describe('cursor overlap and dedupe', () => {
  it('stores the first page as read and moves the cursor to the newest run', () => {
    const { acc, added } = applyPage(freshAccount(T0), page([run(1, 10), run(2, 20)], 30), T0);
    expect(added).toBe(0);
    expect(acc.unread).toBe(0);
    expect(acc.lastSeenAt).toBe(iso(20));
    expect(acc.items.map((i) => i.id)).toEqual([hash(2), hash(1)]);
    expect(acc.items.every((i) => !i.new)).toBe(true);
  });

  it('an empty first page uses the server time as the cursor', () => {
    expect(applyPage(freshAccount(T0), page([], 30), T0).acc.lastSeenAt).toBe(iso(30));
  });

  it('asks from lastSeenAt minus the overlap, or resumes after', () => {
    const acc = { ...freshAccount(T0), lastSeenAt: iso(300) };
    expect(sinceFor(acc)).toEqual({ since: new Date(T0 + 300_000 - OVERLAP_MS).toISOString() });
    expect(sinceFor({ ...acc, after: 'abc' })).toEqual({ after: 'abc' });
    expect(sinceFor(freshAccount(T0))).toEqual({});
    expect(runsPath(A, acc)).toMatch(/^\/api\/points\/runs\?account=0xa{40}&limit=50&since=/);
  });

  it('counts a late commit inside the overlap once, and re-fetched runs never twice', () => {
    let acc = applyPage(freshAccount(T0), page([], 0), T0).acc;
    acc = applyPage(acc, page([run(2, 100)], 110), T0).acc;
    expect(acc.unread).toBe(1);
    // Next poll re-fetches from 100 − 120 s: run 2 again, plus run 1 stamped at 70 s that committed late.
    acc = applyPage(acc, page([run(1, 70), run(2, 100)], 400), T0).acc;
    expect(acc.unread).toBe(2);
    acc = applyPage(acc, page([run(1, 70), run(2, 100)], 700), T0).acc;
    expect(acc.unread).toBe(2);
    expect(acc.items.map((i) => i.id)).toEqual([hash(2), hash(1)]);
  });

  it('prunes seen hashes to the overlap window (a commit later than 120 s behind is documented as lost)', () => {
    let acc = applyPage(freshAccount(T0), page([], 0), T0).acc;
    acc = applyPage(acc, page([run(1, 10), run(2, 500)], 510), T0).acc;
    expect(Object.keys(acc.seen)).toEqual([hash(2)]);
    expect(acc.lastSeenAt).toBe(iso(500));
  });

  it('follows next for up to three pages, then resumes from after with no gap', async () => {
    const rows = Array.from({ length: 180 }, (_, i) => run(i + 1, 1000 + Math.floor(i / 4)));
    const server = fakeServer(rows, 50);
    // Tracked before any of these runs.
    let acc: AccountState = applyPage(freshAccount(T0), page([], 900), T0).acc;
    acc = (await pollAccount(A, acc, server.fetchRuns, clock(2000), half))!;
    expect(server.requests).toHaveLength(3);
    expect(acc.unread).toBe(150);
    expect(acc.after).toBeTruthy();
    expect(server.requests[1]).toContain('after=');
    acc = (await pollAccount(A, acc, server.fetchRuns, clock(2300), half))!;
    expect(server.requests[3]).toContain('after=');
    expect(acc.unread).toBe(180);
    expect(acc.after).toBeUndefined();
    expect(acc.items).toHaveLength(MAX_ITEMS);
    expect(acc.items[0].id).toBe(hash(180));
    // Then back to since-polling: nothing new is counted.
    acc = (await pollAccount(A, acc, server.fetchRuns, clock(2600), half))!;
    expect(server.requests[4]).toContain('since=');
    expect(acc.unread).toBe(180);
  });
});

describe('unread count', () => {
  it('accumulates across polls beyond the 30 kept items, and only Mark all as read clears it', () => {
    let acc = applyPage(freshAccount(T0), page([], 0), T0).acc;
    acc = applyPage(acc, page(Array.from({ length: 25 }, (_, i) => run(i + 1, 10 + i)), 100), T0).acc;
    acc = applyPage(acc, page(Array.from({ length: 40 }, (_, i) => run(100 + i, 200 + i)), 300), T0).acc;
    expect(acc.unread).toBe(65);
    expect(acc.items).toHaveLength(MAX_ITEMS);
    expect(acc.items.every((i) => i.new)).toBe(true);
    const read = markAllRead(acc);
    expect(read.unread).toBe(0);
    expect(read.items.some((i) => i.new)).toBe(false);
    expect(read.items).toHaveLength(MAX_ITEMS);
  });

  it('badge text at 0, 1, 99 and 100', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(1)).toBe('1');
    expect(badgeText(99)).toBe('99');
    expect(badgeText(100)).toBe('99+');
  });

  it('badge title follows the state', () => {
    const s = switchAccount(emptyState(), A, T0).state;
    expect(badgeState(emptyState()).title).toBe('HEUNGBU: connect a wallet on x.com to see runs of your cards');
    s.byAccount[A] = { ...s.byAccount[A], unread: 3 };
    expect(badgeState(s)).toEqual({ text: '3', title: 'HEUNGBU: 3 new runs of your cards' });
    expect(badgeState({ ...s, disabled: true })).toEqual({ text: '', title: 'HEUNGBU' });
  });
});

describe('per-account state', () => {
  it('A -> B -> A keeps A\'s count, and the same address is a no-op', () => {
    let s = switchAccount(emptyState(), A, T0).state;
    s.byAccount[A] = { ...s.byAccount[A], unread: 4, lastOkAt: T0 };
    const same = switchAccount(s, A.toUpperCase().replace('0X', '0x'), T0 + 1);
    expect(same.changed).toBe(false);
    expect(same.state).toBe(s);
    s = switchAccount(s, B, T0 + 2).state;
    expect(s.current).toBe(B);
    s = switchAccount(s, A, T0 + 3).state;
    expect(s.current).toBe(A);
    expect(s.byAccount[A].unread).toBe(4);
  });

  it('keeps at most three accounts and evicts the least recently used', () => {
    let s = emptyState();
    s = switchAccount(s, A, T0 + 1).state;
    s = switchAccount(s, B, T0 + 2).state;
    s = switchAccount(s, C, T0 + 3).state;
    s = switchAccount(s, A, T0 + 4).state;
    s = switchAccount(s, D, T0 + 5).state;
    expect(Object.keys(s.byAccount).sort()).toEqual([A, C, D].sort());
    expect(s.current).toBe(D);
  });

  it('polls at once only when the last success is over a minute old', () => {
    let s = switchAccount(emptyState(), A, T0).state;
    expect(switchAccount(emptyState(), A, T0).pollNow).toBe(true);
    s.byAccount[A] = { ...s.byAccount[A], lastOkAt: T0 };
    s = switchAccount(s, B, T0).state;
    expect(switchAccount(s, A, T0 + 30_000).pollNow).toBe(false);
    expect(switchAccount(s, A, T0 + 61_000).pollNow).toBe(true);
  });

  it('ignores junk addresses and junk storage', () => {
    expect(switchAccount(emptyState(), 'nope', T0).changed).toBe(false);
    expect(readState('garbage')).toEqual(emptyState());
    expect(readState({ current: A, byAccount: { [A]: { unread: 2 } } }).byAccount[A].unread).toBe(2);
    expect(readState({ current: A, byAccount: {} }).current).toBeNull();
  });
});

describe('Stop', () => {
  it('stays off: wallet-seen is ignored and nothing is due until Turn on', () => {
    let s: NotifyState = switchAccount(emptyState(), A, T0).state;
    s = { ...s, disabled: true };
    const stored = readState(JSON.parse(JSON.stringify(s)));
    expect(stored.disabled).toBe(true);
    const r = switchAccount(stored, B, T0 + 10);
    expect(r.changed).toBe(false);
    expect(r.state.current).toBe(A);
    expect(due(stored, T0 + 3_600_000)).toBeNull();
    const { disabled: _off, ...on } = stored;
    expect(due(on, T0 + 3_600_000)).toBe(A);
  });
});

describe('backoff', () => {
  it('doubles from five minutes, caps at an hour, jitters ±20 % and never goes under five minutes', () => {
    expect(nextDelay(0, null, 0.5)).toBe(5 * 60_000);
    expect(nextDelay(1, null, 0.5)).toBe(10 * 60_000);
    expect(nextDelay(3, null, 0.5)).toBe(40 * 60_000);
    expect(nextDelay(10, null, 0.5)).toBe(60 * 60_000);
    expect(nextDelay(10, null, 1)).toBe(72 * 60_000);
    expect(nextDelay(10, null, 0)).toBe(48 * 60_000);
    expect(nextDelay(0, null, 0)).toBe(5 * 60_000);
  });

  it('follows Retry-After on a 429', async () => {
    const acc = (await pollAccount(A, freshAccount(T0), async () => ({ status: 429, body: { error: 'slow' }, retryAfter: 42 }), clock(0), half))!;
    expect(acc.failures).toBe(1);
    expect(acc.nextAt).toBe(T0 + 42_000);
  });

  it('a 404 (endpoint not deployed) never retries faster than every five minutes', async () => {
    let acc = freshAccount(T0);
    acc = (await pollAccount(A, acc, async () => ({ status: 404, body: null, retryAfter: null }), clock(0), () => 0))!;
    expect(acc.nextAt - T0).toBeGreaterThanOrEqual(5 * 60_000);
    expect(due({ current: A, byAccount: { [A]: acc } }, T0 + 4 * 60_000)).toBeNull();
  });

  it('errors keep the count and items; success resets failures; a 400 drops the entry', async () => {
    let acc = applyPage(freshAccount(T0), page([], 0), T0).acc;
    acc = applyPage(acc, page([run(1, 10)], 20), T0).acc;
    const failed = (await pollAccount(A, acc, async () => { throw new Error('offline'); }, clock(100), half))!;
    expect(failed.unread).toBe(1);
    expect(failed.items).toEqual(acc.items);
    expect(failed.failures).toBe(1);
    expect(failed.lastErrorAt).toBe(T0 + 100_000);
    const ok = (await pollAccount(A, { ...failed, nextAt: 0 }, fakeServer([run(1, 10)]).fetchRuns, clock(500), half))!;
    expect(ok.failures).toBe(0);
    expect(ok.lastErrorAt).toBe(0);
    expect(await pollAccount(A, acc, async () => ({ status: 400, body: { error: 'invalid account' }, retryAfter: null }), clock(0), half)).toBeNull();
  });

  it('a malformed body counts as a failure', async () => {
    const acc = (await pollAccount(A, freshAccount(T0), async () => ({ status: 200, body: { items: 'x' }, retryAfter: null }), clock(0), half))!;
    expect(acc.failures).toBe(1);
    expect(validateRuns({ now: iso(0), next: null, items: [{ ...run(1, 0), moi: -1 }] })).toBeNull();
  });
});

describe('sender checks and the pin hint', () => {
  const ID = 'ext-id';
  const POPUP = 'chrome-extension://ext-id/popup.html';
  it('accepts wallet-seen only from an x.com top frame', () => {
    expect(isXTopFrame({ id: ID, frameId: 0, origin: 'https://x.com', tab: {} }, ID)).toBe(true);
    expect(isXTopFrame({ id: ID, frameId: 0, url: 'https://twitter.com/home', tab: {} }, ID)).toBe(true);
    expect(isXTopFrame({ id: ID, frameId: 3, origin: 'https://x.com', tab: {} }, ID)).toBe(false);
    expect(isXTopFrame({ id: ID, frameId: 0, origin: 'https://evil.example', tab: {} }, ID)).toBe(false);
    expect(isXTopFrame({ id: ID, frameId: 0, origin: 'https://x.com' }, ID)).toBe(false);
    expect(isXTopFrame({ id: 'other', frameId: 0, origin: 'https://x.com', tab: {} }, ID)).toBe(false);
  });
  it('accepts popup messages only from the popup page', () => {
    expect(isPopup({ id: ID, url: POPUP }, ID, POPUP)).toBe(true);
    expect(isPopup({ id: ID, url: `${POPUP}#x` }, ID, POPUP)).toBe(true);
    expect(isPopup({ id: ID, url: 'https://x.com/', tab: {} }, ID, POPUP)).toBe(false);
    expect(isPopup({ id: ID, url: POPUP, tab: {} }, ID, POPUP)).toBe(false);
  });
  it('shows the pin hint once, only with unread runs and an unpinned icon', () => {
    const s = switchAccount(emptyState(), A, T0).state;
    s.byAccount[A] = { ...s.byAccount[A], unread: 2 };
    expect(wantsPinHint(s, false)).toBe(true);
    expect(wantsPinHint(s, true)).toBe(false);
    expect(wantsPinHint(s, undefined)).toBe(false);
    expect(wantsPinHint({ ...s, pinHintShown: true }, false)).toBe(false);
    expect(wantsPinHint({ ...s, byAccount: { [A]: { ...s.byAccount[A], unread: 0 } } }, false)).toBe(false);
  });
});
