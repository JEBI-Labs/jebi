import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTIFY_KEY, type NotifyState } from '../utils/notify';

/**
 * The worker with fakes for chrome.storage, alarms, runtime, action and fetch: the storage queue
 * and tick, alarm and badge wiring, the 400 path, a forged-address storm, and the popup's
 * Mark all as read / Stop / Turn on round trip.
 */

const EXT_ID = 'test-ext';
const POPUP_URL = `chrome-extension://${EXT_ID}/popup.html`;
const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const X_SENDER = { id: EXT_ID, frameId: 0, origin: 'https://x.com', url: 'https://x.com/home', tab: { id: 1 } };
const POPUP_SENDER = { id: EXT_ID, url: POPUP_URL };
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;

type Listener = (...args: any[]) => unknown;

function fakeBrowser() {
  const store: Record<string, unknown> = {};
  const listeners: Record<string, Listener[]> = { message: [], alarm: [], startup: [], installed: [] };
  const alarms = new Map<string, { name: string; periodInMinutes?: number }>();
  const badge = { text: '', title: '', bg: '', fg: '' };
  let writes = 0;
  const on = (k: string) => ({ addListener: (l: Listener) => listeners[k].push(l) });
  const browser = {
    runtime: { id: EXT_ID, getURL: (p: string) => `chrome-extension://${EXT_ID}${p}`, onMessage: on('message'), onStartup: on('startup'), onInstalled: on('installed') },
    storage: {
      local: {
        get: async (k: string) => (k in store ? { [k]: structuredClone(store[k]) } : {}),
        set: async (o: Record<string, unknown>) => { writes++; Object.assign(store, structuredClone(o)); },
      },
    },
    alarms: {
      get: async (n: string) => alarms.get(n),
      create: async (n: string, o: { periodInMinutes?: number }) => { alarms.set(n, { name: n, ...o }); },
      onAlarm: on('alarm'),
    },
    action: {
      setBadgeText: async ({ text }: { text: string }) => { badge.text = text; },
      setBadgeBackgroundColor: async ({ color }: { color: string }) => { badge.bg = color; },
      setBadgeTextColor: async ({ color }: { color: string }) => { badge.fg = color; },
      setTitle: async ({ title }: { title: string }) => { badge.title = title; },
      getUserSettings: async () => ({ isOnToolbar: false }),
    },
  };
  const send = (message: unknown, sender: unknown) => new Promise((resolve) => {
    listeners.message[0](message, sender, resolve);
  });
  const fireAlarm = () => listeners.alarm.forEach((l) => l({ name: 'jebi-notify' }));
  return { browser, store, listeners, alarms, badge, send, fireAlarm, writes: () => writes };
}

/** A fake /api/points/runs: `runs` is the server's list (ascending); each request is recorded. */
function fakeApi() {
  const runs: Array<{ id: string; shortId: string; title: string; moi: number; bonus: number; createdAt: string }> = [];
  const requests: string[] = [];
  let reply: ((url: string) => Response | Promise<Response>) | null = null;
  const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
    requests.push(url);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    if (reply) return reply(url);
    const since = new URL(url).searchParams.get('since');
    const items = since ? runs.filter((r) => r.createdAt >= since) : runs.slice(-50);
    return new Response(JSON.stringify({ account: A, now: new Date().toISOString(), next: null, items }), { status: 200 });
  });
  return { runs, requests, fetchFn, setReply: (f: typeof reply) => { reply = f; } };
}

let fb: ReturnType<typeof fakeBrowser>;
let api: ReturnType<typeof fakeApi>;
const state = () => fb.store[NOTIFY_KEY] as NotifyState;

async function boot(initial?: NotifyState) {
  vi.resetModules();
  fb = fakeBrowser();
  api = fakeApi();
  if (initial) fb.store[NOTIFY_KEY] = initial;
  vi.stubGlobal('fetch', api.fetchFn);
  vi.doMock('wxt/browser', () => ({ browser: fb.browser }));
  const mod = await import('../entrypoints/background');
  (mod.default as { main: () => void }).main();
  await vi.waitFor(() => expect(fb.alarms.size).toBe(1));
}

const addRun = (n: number, agoMs: number, moi = 5) =>
  api.runs.push({ id: hash(n), shortId: 'aaaa1111', title: `Card ${n}`, moi, bonus: 0, createdAt: new Date(Date.now() - agoMs).toISOString() });

/** Lets the worker's fire-and-forget ticks finish. */
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => vi.useRealTimers());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('wxt/browser');
});

describe('alarm and badge wiring', () => {
  it('creates the 5-minute alarm at start and recreates it on startup and install', async () => {
    await boot();
    expect(fb.alarms.get('jebi-notify')).toMatchObject({ periodInMinutes: 5 });
    fb.alarms.clear();
    fb.listeners.startup.forEach((l) => l());
    await vi.waitFor(() => expect(fb.alarms.size).toBe(1));
    fb.alarms.clear();
    fb.listeners.installed.forEach((l) => l({ reason: 'update' }));
    await vi.waitFor(() => expect(fb.alarms.size).toBe(1));
  });

  it('redraws the badge from storage at start (badge text does not survive a restart)', async () => {
    await boot({ current: A, byAccount: { [A]: { lastSeenAt: null, seen: {}, unread: 4, items: [], failures: 0, nextAt: 0, lastOkAt: 1, lastErrorAt: 0, touchedAt: 1 } } });
    await vi.waitFor(() => expect(fb.badge.text).toBe('4'));
    expect(fb.badge).toMatchObject({ bg: '#F0AE3C', fg: '#0B0A08', title: 'HEUNGBU: 4 new runs of your cards' });
  });
});

describe('wallet-seen, tick and the queue', () => {
  it('a new wallet polls once (first page read), then the alarm counts new runs on the badge', async () => {
    await boot();
    addRun(1, 3_600_000);
    expect(await fb.send({ kind: 'wallet-seen', account: A }, X_SENDER)).toBeNull();
    await vi.waitFor(() => expect(state().byAccount[A].lastOkAt).toBeGreaterThan(0));
    expect(api.requests).toHaveLength(1);
    expect(api.requests[0]).toContain(`account=${A}`);
    expect(api.requests[0]).not.toContain('since=');
    expect(state().byAccount[A].unread).toBe(0);
    expect(fb.badge.text).toBe('');

    addRun(2, 1000);
    addRun(3, 500);
    fb.fireAlarm();
    await vi.waitFor(() => expect(state().byAccount[A].unread).toBe(2));
    expect(api.requests[1]).toContain('since=');
    expect(fb.badge.text).toBe('2');
  });

  it('refuses wallet-seen from anything but an x.com top frame', async () => {
    await boot();
    expect(await fb.send({ kind: 'wallet-seen', account: A }, { ...X_SENDER, frameId: 2 })).toEqual({ error: 'not allowed' });
    expect(await fb.send({ kind: 'wallet-seen', account: A }, { ...X_SENDER, origin: 'https://evil.example', url: 'https://evil.example/' })).toEqual({ error: 'not allowed' });
    expect(await fb.send({ kind: 'wallet-seen', account: A }, POPUP_SENDER)).toEqual({ error: 'not allowed' });
    expect(fb.store[NOTIFY_KEY]).toBeUndefined();
  });

  it('a slow fetch does not block Mark all as read, and its result merges after it', async () => {
    await boot();
    expect(await fb.send({ kind: 'wallet-seen', account: A }, X_SENDER)).toBeNull();
    await vi.waitFor(() => expect(state().byAccount[A].lastOkAt).toBeGreaterThan(0));
    addRun(1, 1000);
    fb.fireAlarm();
    await vi.waitFor(() => expect(state().byAccount[A].unread).toBe(1));
    let release!: () => void;
    api.setReply(async (url) => {
      await new Promise<void>((r) => { release = r; });
      const since = new URL(url).searchParams.get('since')!;
      return new Response(JSON.stringify({ account: A, now: new Date().toISOString(), next: null, items: api.runs.filter((r) => r.createdAt >= since) }), { status: 200 });
    });
    addRun(2, 500);
    fb.fireAlarm();
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    // The fetch is hanging; the popup's Mark all as read still goes through at once.
    expect(await fb.send({ kind: 'notify-mark-read' }, POPUP_SENDER)).toBeNull();
    expect(state().byAccount[A].unread).toBe(0);
    release();
    await vi.waitFor(() => expect(state().byAccount[A].unread).toBe(1));
    expect(state().byAccount[A].items.find((i) => i.id === hash(1))!.new).toBe(false);
    expect(fb.badge.text).toBe('1');
  });

  it('skips the storage write when nothing changed', async () => {
    await boot();
    await fb.send({ kind: 'notify-stop' }, POPUP_SENDER);
    const n = fb.writes();
    await fb.send({ kind: 'notify-stop' }, POPUP_SENDER);
    await fb.send({ kind: 'notify-mark-read' }, POPUP_SENDER);
    expect(fb.writes()).toBe(n);
  });
});

describe('400 path', () => {
  it('drops the account on invalid account only', async () => {
    await boot();
    api.setReply(() => new Response(JSON.stringify({ error: 'invalid account' }), { status: 400 }));
    await fb.send({ kind: 'wallet-seen', account: A }, X_SENDER);
    await vi.waitFor(() => expect(state().byAccount[A]).toBeUndefined());
    expect(state().current).toBeNull();
  });

  it('any other 400 clears the cursor and backs off', async () => {
    const acc = { lastSeenAt: new Date().toISOString(), after: 'stale', seen: {}, unread: 2, items: [], failures: 0, nextAt: 0, lastOkAt: 1, lastErrorAt: 0, touchedAt: 1 };
    await boot({ current: A, byAccount: { [A]: acc } });
    api.setReply(() => new Response(JSON.stringify({ error: 'invalid after' }), { status: 400 }));
    fb.fireAlarm();
    await vi.waitFor(() => expect(state().byAccount[A].failures).toBe(1));
    expect(state().byAccount[A].after).toBeUndefined();
    expect(state().byAccount[A].unread).toBe(2);
    expect(state().byAccount[A].nextAt).toBeGreaterThan(Date.now() + 4 * 60_000);
  });
});

describe('forged-address storm', () => {
  it('cycling many addresses is throttled: at most one fetch, the real account keeps its unread runs', async () => {
    await boot();
    addRun(1, 3_600_000);
    await fb.send({ kind: 'wallet-seen', account: A }, X_SENDER);
    await vi.waitFor(() => expect(state().byAccount[A].lastOkAt).toBeGreaterThan(0));
    addRun(2, 500);
    fb.fireAlarm();
    await vi.waitFor(() => expect(state().byAccount[A].unread).toBe(1));
    const fetchesBefore = api.requests.length;
    for (let i = 0; i < 12; i++) {
      await fb.send({ kind: 'wallet-seen', account: `0x${(0xb0 + i).toString(16).repeat(20)}` }, X_SENDER);
    }
    await settle();
    expect(api.requests.length - fetchesBefore).toBe(0); // A was fetched under a minute ago
    const s = state();
    expect(Object.keys(s.byAccount)).toHaveLength(3);
    expect(s.byAccount[A].unread).toBe(1);
    expect(s.switches!.length).toBeLessThanOrEqual(3);
  });
});

describe('popup round trip', () => {
  it('Stop stays off through wallet-seen until Turn on; Mark all as read clears the badge', async () => {
    await boot();
    await fb.send({ kind: 'wallet-seen', account: A }, X_SENDER);
    await vi.waitFor(() => expect(state().byAccount[A].lastOkAt).toBeGreaterThan(0));
    addRun(1, 500);
    fb.fireAlarm();
    await vi.waitFor(() => expect(fb.badge.text).toBe('1'));

    expect(await fb.send({ kind: 'notify-mark-read' }, POPUP_SENDER)).toBeNull();
    expect(fb.badge.text).toBe('');
    expect(state().byAccount[A].unread).toBe(0);

    expect(await fb.send({ kind: 'notify-stop' }, POPUP_SENDER)).toBeNull();
    expect(state().disabled).toBe(true);
    expect(fb.badge.title).toBe('HEUNGBU');
    const n = api.requests.length;
    addRun(2, 100);
    await fb.send({ kind: 'wallet-seen', account: '0xcccccccccccccccccccccccccccccccccccccccc' }, X_SENDER);
    fb.fireAlarm();
    await settle();
    expect(api.requests.length).toBe(n);
    expect(state().current).toBe(A);

    expect(await fb.send({ kind: 'notify-start' }, POPUP_SENDER)).toBeNull();
    expect(state().disabled).toBeUndefined();
    fb.fireAlarm();
    await vi.waitFor(() => expect(fb.badge.text).toBe('1'));
  });

  it('refuses popup messages from a tab or a content script', async () => {
    await boot();
    expect(await fb.send({ kind: 'notify-stop' }, { ...POPUP_SENDER, tab: { id: 3 } })).toEqual({ error: 'not allowed' });
    expect(await fb.send({ kind: 'notify-stop' }, X_SENDER)).toEqual({ error: 'not allowed' });
    expect(fb.store[NOTIFY_KEY]).toBeUndefined();
  });

  it('notify-status reports the pin hint for an unpinned icon with unread runs', async () => {
    await boot({ current: A, byAccount: { [A]: { lastSeenAt: null, seen: {}, unread: 2, items: [], failures: 0, nextAt: 0, lastOkAt: 1, lastErrorAt: 0, touchedAt: 1 } } });
    expect(await fb.send({ kind: 'notify-status' }, X_SENDER)).toEqual({ showPinHint: true });
    await fb.send({ kind: 'notify-pin-dismiss' }, X_SENDER);
    expect(await fb.send({ kind: 'notify-status' }, X_SENDER)).toEqual({ showPinHint: false });
  });
});
