/**
 * The run badge: pure state logic for the worker (entrypoints/background.ts) and the toolbar popup.
 * No browser APIs here; time, randomness and the network are passed in, so test/notify.test.ts
 * covers the cursor overlap, per-account state, the unread count, Stop and the backoff with fakes.
 *
 * State lives in chrome.storage.local under NOTIFY_KEY (docs/extension.md "Run badge"):
 *  - `current`: the last wallet address seen on x.com; `byAccount` keeps up to MAX_ACCOUNTS (LRU);
 *  - per account: a time cursor, the tx hashes inside the overlap window, an unread counter that
 *    only "Mark all as read" clears, the most recent MAX_ITEMS runs, and backoff timers;
 *  - `disabled`: set by Stop; only "Turn on" clears it.
 */

export const NOTIFY_KEY = 'jebi.notify';
export const ALARM_NAME = 'jebi-notify';
export const POLL_MINUTES = 5;
export const MAX_ACCOUNTS = 3;
export const MAX_ITEMS = 30;
/** Polls re-fetch this far behind the newest run seen: claims can commit out of createdAt order. */
export const OVERLAP_MS = 120_000;
/** A wallet-seen or a popup open polls at once only when the last success is older than this. */
export const FRESH_MS = 60_000;
/** Pages followed per tick; the rest resumes from `after` on the next tick. */
export const MAX_PAGES = 3;
export const PAGE_LIMIT = 50;
/** At most this many account switches per SWITCH_WINDOW_MS; more are ignored (forged-address storms). */
export const MAX_SWITCHES = 3;
export const SWITCH_WINDOW_MS = 60_000;
const BASE_DELAY_MS = POLL_MINUTES * 60_000;
const MAX_DELAY_MS = 60 * 60_000;

export interface RunItem {
  id: string;
  shortId: string;
  title: string;
  moi: number;
  bonus: number;
  createdAt: string;
  /** Unread (arrived after the account was first tracked, not yet marked read). */
  new?: boolean;
}

export interface AccountState {
  /** Newest createdAt seen (server time), or null before the first success. */
  lastSeenAt: string | null;
  /** Keyset to resume paging from when a tick stopped at MAX_PAGES. */
  after?: string;
  /** txHash -> createdAt, for hashes at or after lastSeenAt − OVERLAP_MS. */
  seen: Record<string, string>;
  unread: number;
  /** Newest first, at most MAX_ITEMS. */
  items: RunItem[];
  failures: number;
  /** No poll before this time (ms). 0 = due. */
  nextAt: number;
  /** Last successful poll (ms), 0 = never. */
  lastOkAt: number;
  /** Last failed poll (ms), 0 = none since the last success. */
  lastErrorAt: number;
  /** For the LRU (ms). */
  touchedAt: number;
}

export interface NotifyState {
  disabled?: true;
  current: string | null;
  pinHintShown?: true;
  /** Last time any account was fetched (ms): immediate polls wait FRESH_MS after it, whatever the account. */
  lastPollAt?: number;
  /** Times of recent account switches (ms), for the switch cap. */
  switches?: number[];
  byAccount: Record<string, AccountState>;
}

export interface RunsPage {
  account: string;
  now: string;
  next: string | null;
  items: RunItem[];
}

const ACCOUNT_RE = /^0x[0-9a-fA-F]{40}$/;
const HASH_RE = /^0x[0-9a-f]{64}$/;
const SHORT_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

export const emptyState = (): NotifyState => ({ current: null, byAccount: {} });

export function freshAccount(now: number): AccountState {
  return { lastSeenAt: null, seen: {}, unread: 0, items: [], failures: 0, nextAt: 0, lastOkAt: 0, lastErrorAt: 0, touchedAt: now };
}

/** A lowercase address, or null. */
export function normalizeAccount(raw: unknown): string | null {
  return typeof raw === 'string' && ACCOUNT_RE.test(raw) ? raw.toLowerCase() : null;
}

/** Whatever is in storage, made safe to use (bad shapes reset to empty). */
export function readState(raw: unknown): NotifyState {
  if (!raw || typeof raw !== 'object') return emptyState();
  const r = raw as Partial<NotifyState>;
  const byAccount: Record<string, AccountState> = {};
  if (r.byAccount && typeof r.byAccount === 'object') {
    for (const [k, v] of Object.entries(r.byAccount)) {
      if (normalizeAccount(k) === k && v && typeof v === 'object') byAccount[k] = { ...freshAccount(0), ...v };
    }
  }
  const current = normalizeAccount(r.current);
  const switches = Array.isArray(r.switches) ? r.switches.filter((t): t is number => typeof t === 'number').slice(-MAX_SWITCHES) : [];
  return {
    ...(r.disabled === true && { disabled: true as const }),
    ...(r.pinHintShown === true && { pinHintShown: true as const }),
    ...(typeof r.lastPollAt === 'number' && { lastPollAt: r.lastPollAt }),
    ...(switches.length && { switches }),
    current: current && byAccount[current] ? current : null,
    byAccount,
  };
}

/** Whether an immediate poll (wallet-seen, popup open, Turn on) may run: no fetch of any account in FRESH_MS. */
export function mayPollNow(state: NotifyState, now: number): boolean {
  return !state.lastPollAt || now - state.lastPollAt > FRESH_MS;
}

/** Eviction order: entries with nothing to lose go first (never checked, then no unread), then the oldest. */
function keepScore(a: AccountState): number {
  return (a.unread > 0 ? 2 : 0) + (a.lastOkAt > 0 ? 1 : 0);
}

/**
 * A wallet address reported by x.com. No-op when it is the current one, notifications are
 * stopped, or MAX_SWITCHES switches already happened in the last minute (the address comes from
 * forgeable page events, so a storm of them must not poll or evict without limit). Otherwise it
 * becomes current (created fresh if new) and the store is trimmed to MAX_ACCOUNTS, evicting
 * accounts with unread runs last. `pollNow`: its last success is over FRESH_MS old and no account
 * was fetched in FRESH_MS.
 */
export function switchAccount(state: NotifyState, raw: unknown, now: number): { state: NotifyState; changed: boolean; pollNow: boolean } {
  const account = normalizeAccount(raw);
  if (!account || state.disabled || account === state.current) return { state, changed: false, pollNow: false };
  const recent = (state.switches ?? []).filter((t) => now - t < SWITCH_WINDOW_MS);
  if (recent.length >= MAX_SWITCHES) return { state, changed: false, pollNow: false };
  const byAccount = { ...state.byAccount };
  const entry = { ...(byAccount[account] ?? freshAccount(now)), touchedAt: now };
  byAccount[account] = entry;
  const others = Object.keys(byAccount).filter((k) => k !== account)
    .sort((a, b) => keepScore(byAccount[b]) - keepScore(byAccount[a]) || byAccount[b].touchedAt - byAccount[a].touchedAt);
  for (const k of others.slice(MAX_ACCOUNTS - 1)) delete byAccount[k];
  const next = { ...state, current: account, byAccount, switches: [...recent, now] };
  return { state: next, changed: true, pollNow: now - entry.lastOkAt > FRESH_MS && mayPollNow(state, now) };
}

/** The query for the next request: resume `after`, else `since` = lastSeenAt − overlap, else none (first). */
export function sinceFor(acc: AccountState): { after: string } | { since: string } | Record<string, never> {
  if (acc.after) return { after: acc.after };
  if (acc.lastSeenAt) return { since: new Date(new Date(acc.lastSeenAt).getTime() - OVERLAP_MS).toISOString() };
  return {};
}

export function runsPath(account: string, acc: AccountState): string {
  const q = new URLSearchParams({ account, limit: String(PAGE_LIMIT), ...sinceFor(acc) });
  return `/api/points/runs?${q.toString()}`;
}

/** Shape-checks a response body; null when it is not a runs page. */
export function validateRuns(body: unknown): RunsPage | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.now !== 'string' || Number.isNaN(Date.parse(b.now))) return null;
  if (b.next !== null && typeof b.next !== 'string') return null;
  if (!Array.isArray(b.items)) return null;
  const items: RunItem[] = [];
  for (const raw of b.items) {
    const i = raw as Record<string, unknown>;
    if (!i || typeof i.id !== 'string' || !HASH_RE.test(i.id)) return null;
    if (typeof i.shortId !== 'string' || !SHORT_ID_RE.test(i.shortId)) return null;
    if (typeof i.createdAt !== 'string' || Number.isNaN(Date.parse(i.createdAt))) return null;
    const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
    const moi = int(i.moi);
    const bonus = int(i.bonus);
    if (moi === null || bonus === null) return null;
    items.push({ id: i.id, shortId: i.shortId, title: typeof i.title === 'string' ? i.title.slice(0, 200) : '', moi, bonus, createdAt: i.createdAt });
  }
  return { account: typeof b.account === 'string' ? b.account : '', now: b.now, next: (b.next as string | null) ?? null, items };
}

const ms = (iso: string) => new Date(iso).getTime();

/**
 * Folds one page into the account. On the very first page of an account the runs are stored as
 * read. Afterwards every run not in `seen` counts once: it is added to `seen`, bumps `unread` and
 * goes to the top of `items`. `seen` is then pruned to the overlap window behind lastSeenAt.
 */
export function applyPage(acc: AccountState, page: RunsPage, now: number): { acc: AccountState; added: number } {
  const first = acc.lastSeenAt === null && !acc.after;
  const seen = { ...acc.seen };
  let items = acc.items.slice();
  let unread = acc.unread;
  let newest = acc.lastSeenAt ? ms(acc.lastSeenAt) : 0;
  let added = 0;
  for (const it of page.items) {
    newest = Math.max(newest, ms(it.createdAt));
    if (seen[it.id]) continue;
    seen[it.id] = it.createdAt;
    if (first) {
      items.unshift({ ...it, new: false });
    } else {
      items = items.filter((x) => x.id !== it.id);
      items.unshift({ ...it, new: true });
      unread += 1;
      added += 1;
    }
  }
  items.sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
  const lastSeenAt = newest ? new Date(newest).toISOString() : first ? page.now : acc.lastSeenAt;
  const floor = (lastSeenAt ? ms(lastSeenAt) : 0) - OVERLAP_MS;
  for (const [h, at] of Object.entries(seen)) if (ms(at) < floor) delete seen[h];
  const next: AccountState = {
    ...acc, lastSeenAt, seen, unread, items: items.slice(0, MAX_ITEMS),
    failures: 0, nextAt: 0, lastOkAt: now, lastErrorAt: 0,
  };
  if (page.next) next.after = page.next;
  else delete next.after;
  return { acc: next, added };
}

export function markAllRead(acc: AccountState): AccountState {
  return { ...acc, unread: 0, items: acc.items.map((i) => ({ ...i, new: false })) };
}

/** `''` at 0, `'1'`–`'99'`, then `'99+'`. */
export function badgeText(unread: number): string {
  if (!unread || unread < 0) return '';
  return unread > 99 ? '99+' : String(unread);
}

export function badgeState(state: NotifyState): { text: string; title: string } {
  if (state.disabled) return { text: '', title: 'HEUNGBU' };
  const acc = state.current ? state.byAccount[state.current] : undefined;
  if (!acc) return { text: '', title: 'HEUNGBU: connect a wallet on x.com to see runs of your cards' };
  const n = acc.unread;
  return { text: badgeText(n), title: n ? `HEUNGBU: ${n} new run${n === 1 ? '' : 's'} of your cards` : 'HEUNGBU: no new runs of your cards' };
}

/**
 * Delay before the next try after a failure. `failures` is the count before this one.
 * 5 min × 2^failures, capped at 60 min, ±20 % jitter, never under 5 min (the alarm period). A 429's
 * Retry-After wins when it is given.
 */
export function nextDelay(failures: number, retryAfterSec: number | null, rand: number): number {
  const r = Math.min(1, Math.max(0, rand));
  // Retry-After plus up to 20 % (never earlier than the server asked), so clients do not return together.
  if (retryAfterSec !== null && Number.isFinite(retryAfterSec) && retryAfterSec > 0) return Math.round(Math.min(retryAfterSec * 1000 * (1 + 0.2 * r), MAX_DELAY_MS));
  const base = Math.min(BASE_DELAY_MS * 2 ** Math.max(0, failures), MAX_DELAY_MS);
  const jittered = base * (0.8 + 0.4 * r);
  return Math.round(Math.max(BASE_DELAY_MS, jittered));
}

export function onFailure(acc: AccountState, retryAfterSec: number | null, now: number, rand: number): AccountState {
  return { ...acc, failures: acc.failures + 1, nextAt: now + nextDelay(acc.failures, retryAfterSec, rand), lastErrorAt: now };
}

/**
 * Whether the current account may be polled now. `immediate` (wallet-seen, popup open, Turn on):
 * also skip when its last success is under FRESH_MS old or any account was fetched in FRESH_MS.
 */
export function due(state: NotifyState, now: number, immediate = false): string | null {
  if (state.disabled || !state.current) return null;
  const acc = state.byAccount[state.current];
  if (!acc || now < acc.nextAt) return null;
  if (immediate && ((acc.lastOkAt && now - acc.lastOkAt <= FRESH_MS) || !mayPollNow(state, now))) return null;
  return state.current;
}

/**
 * Folds a finished poll of `account` into the state as it is now. The fetch ran outside the
 * storage queue, so the entry may have changed meanwhile: gone (evicted) → the result is dropped;
 * marked read → only the runs this poll added stay unread. `after === null`: drop the entry.
 */
export function mergePoll(state: NotifyState, account: string, before: AccountState, after: AccountState | null): NotifyState {
  const cur = state.byAccount[account];
  if (!cur) return state;
  const byAccount = { ...state.byAccount };
  if (!after) {
    delete byAccount[account];
    return { ...state, byAccount, current: state.current === account ? null : state.current };
  }
  const added = Math.max(0, after.unread - before.unread);
  const readNow = new Set(cur.items.filter((i) => !i.new).map((i) => i.id));
  const items = after.items.map((i) => (i.new && readNow.has(i.id) ? { ...i, new: false } : i));
  byAccount[account] = { ...after, touchedAt: cur.touchedAt, unread: cur.unread + added, items };
  return { ...state, byAccount };
}

export interface FetchResult { status: number; body: unknown; retryAfter: number | null }
export type FetchRuns = (path: string) => Promise<FetchResult>;

/**
 * One poll of `account`: up to MAX_PAGES pages, folded into its state. Returns the new state of
 * that account, or null when the server refused the address (400 invalid account) and the entry should go.
 * Errors never touch the unread count or items, only the backoff.
 */
export async function pollAccount(account: string, start: AccountState, fetchRuns: FetchRuns, now: () => number, rand: () => number): Promise<AccountState | null> {
  let acc = start;
  for (let i = 0; i < MAX_PAGES; i++) {
    let res: FetchResult;
    try {
      res = await fetchRuns(runsPath(account, acc));
    } catch {
      return onFailure(acc, null, now(), rand());
    }
    if (res.status === 400) {
      // Only a refused address drops the entry; any other 400 (a stale cursor) restarts from since.
      if ((res.body as { error?: unknown } | null)?.error === 'invalid account') return null;
      const { after: _stale, ...rest } = acc;
      return onFailure(rest, null, now(), rand());
    }
    const page = res.status === 200 ? validateRuns(res.body) : null;
    if (!page) return onFailure(acc, res.status === 429 || res.status === 503 ? res.retryAfter : null, now(), rand());
    acc = applyPage(acc, page, now()).acc;
    if (!page.next) break;
  }
  return acc;
}

/** "3 minutes ago", "yesterday" (Intl.RelativeTimeFormat, English, numeric: auto). */
export function relativeTime(iso: string | number, now: number): string {
  const t = typeof iso === 'number' ? iso : new Date(iso).getTime();
  const s = Math.round((t - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const abs = Math.abs(s);
  if (abs < 45) return rtf.format(0, 'second');
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(s / 3600), 'hour');
  if (abs < 30 * 86_400) return rtf.format(Math.round(s / 86_400), 'day');
  return rtf.format(Math.round(s / (30 * 86_400)), 'month');
}

// ---- sender checks (runtime.onMessage) ------------------------------------------------------

export interface SenderLike { id?: string; url?: string; origin?: string; frameId?: number; tab?: unknown }

const X_ORIGINS = new Set(['https://x.com', 'https://twitter.com']);

function originOf(sender: SenderLike): string | null {
  if (sender.origin) return sender.origin;
  try {
    return sender.url ? new URL(sender.url).origin : null;
  } catch {
    return null;
  }
}

/**
 * A content script in the top frame of x.com or twitter.com. This proves where the message came
 * from, not that the address in it is real: the content script learns the address from page-world
 * postMessage events, which any script on x.com can forge. The impact is a wrong badge.
 */
export function isXTopFrame(sender: SenderLike, extensionId: string): boolean {
  if (sender.id !== extensionId || sender.frameId !== 0 || !sender.tab) return false;
  const origin = originOf(sender);
  return !!origin && X_ORIGINS.has(origin);
}

/** The extension's own popup page (an extension page has no tab). */
export function isPopup(sender: SenderLike, extensionId: string, popupUrl: string): boolean {
  if (sender.id !== extensionId || sender.tab || !sender.url) return false;
  return sender.url.split(/[?#]/)[0] === popupUrl;
}

/** Whether the panel should show the one-time pin hint. */
export function wantsPinHint(state: NotifyState, isOnToolbar: boolean | undefined): boolean {
  if (state.disabled || state.pinHintShown || isOnToolbar !== false || !state.current) return false;
  return (state.byAccount[state.current]?.unread ?? 0) > 0;
}
