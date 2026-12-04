import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import type { BackgroundRequest, NotifyStatus, PopupRequest } from '../utils/messages';
import { GIWA_ID, RPC_URLS } from '../utils/chains';
import { DEFAULT_API_BASE } from '../utils/hosts';
import { flashblocksRpc } from '../utils/flashblocks';
import {
  ALARM_NAME, badgeState, due, isPopup, isXTopFrame, markAllRead, mergePoll, NOTIFY_KEY, POLL_MINUTES, pollAccount, readState,
  switchAccount, wantsPinHint, type AccountState, type FetchResult, type NotifyState,
} from '../utils/notify';
import { BADGE_BG, BADGE_TEXT } from './x.content/theme';

/**
 * Network relay for the content script.
 *
 * Everything that needs a host permission lives here: the JEBI API, the GIWA and Sepolia RPCs, and
 * unwrapping t.co redirects. Handlers never throw across the message boundary — errors are
 * returned as `{ error }` so the card can render them.
 *
 * It also keeps the run badge (docs/extension.md "Run badge"): an alarm every five minutes asks
 * /api/points/runs for new runs of the current wallet's cards, and the toolbar badge shows the
 * unread count. State lives in storage (utils/notify), never in worker variables.
 */

const API_BASE = (import.meta.env.WXT_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');
/** WXT_FLASHBLOCKS_RPC: GIWA Flashblocks endpoint for fast receipts (display only); off when unset. */
const FLASHBLOCKS_RPC = flashblocksRpc(import.meta.env.WXT_FLASHBLOCKS_RPC);

let rpcId = 0;

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Hits the calls API and surfaces the server's own `{ error }` message on non-2xx. */
async function callFetch(url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(url, init);
  const body = await readJson(res);
  if (!res.ok) {
    const serverMessage = (body as { error?: unknown } | null)?.error;
    throw new Error(
      typeof serverMessage === 'string' ? serverMessage : `Request failed (${res.status})`,
    );
  }
  return body;
}

async function rpcCall(url: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  if (!res.ok) throw new Error(`RPC request failed (${res.status})`);
  const body = (await readJson(res)) as { result?: unknown; error?: { message?: string; data?: unknown } } | null;
  // Revert data (a custom error selector) rides along in the message so callers can decode it.
  if (body?.error) {
    const data = typeof body.error.data === 'string' ? ` ${body.error.data}` : '';
    throw new Error(`${body.error.message ?? 'RPC error'}${data}`);
  }
  // `result` is legitimately null while a transaction is still pending.
  return body?.result ?? null;
}

async function handle(request: BackgroundRequest): Promise<unknown> {
  switch (request.kind) {
    case 'resolve-tco': {
      // X wraps links in t.co; follow the redirect to recover the real JEBI URL.
      const res = await fetch(request.url, { redirect: 'follow' });
      let finalUrl = res.url;
      // Browser user-agents can get a 200 HTML shim from t.co (meta refresh +
      // location.replace) instead of an HTTP redirect — dig the target out of the body.
      if (/^https?:\/\/t\.co\//.test(finalUrl)) {
        const html = await res.text();
        const viaScript = html.match(/location\.replace\("([^"]+)"\)/);
        const viaMeta = html.match(/URL=([^"'>\s]+)/i);
        const target = viaScript?.[1] ?? viaMeta?.[1];
        if (target) finalUrl = target.replace(/\\\//g, '/');
      }
      console.info('[JEBI] resolve-tco', request.url, '->', finalUrl);
      return { finalUrl };
    }

    case 'call-get':
      return callFetch(`${API_BASE}/api/calls/${request.shortId}${request.qs ?? ''}`);

    case 'call-post':
      return callFetch(`${API_BASE}/api/calls/${request.shortId}${request.qs}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: request.account }),
      });

    case 'rpc': {
      if (request.fast) {
        if (!FLASHBLOCKS_RPC || (request.chainId ?? GIWA_ID) !== GIWA_ID) throw new Error('Flashblocks RPC not configured');
        return await rpcCall(FLASHBLOCKS_RPC, request.method, request.params);
      }
      const urls = RPC_URLS[request.chainId ?? GIWA_ID];
      if (!urls) throw new Error(`No RPC configured for chain ${request.chainId}`);
      let lastError: unknown;
      // Try each public RPC in turn; a flaky endpoint should not fail a receipt poll.
      for (const url of urls) {
        try {
          return await rpcCall(url, request.method, request.params);
        } catch (e) {
          lastError = e;
        }
      }
      throw lastError instanceof Error ? lastError : new Error('RPC error');
    }

    case 'api': {
      // Only the JEBI API, only under /api/ — the content script cannot aim this anywhere else.
      if (!/^\/api\/[A-Za-z0-9/_.\-]*(\?[^#]*)?$/.test(request.path)) throw new Error('bad api path');
      const res = await fetch(`${API_BASE}${request.path}`, {
        method: request.method,
        headers: request.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: request.body !== undefined ? JSON.stringify(request.body) : undefined,
      });
      return { status: res.status, ok: res.ok, body: await readJson(res) };
    }

    case 'icon': {
      if (!/^https?:\/\//.test(request.url)) throw new Error('bad icon url');
      const res = await fetch(request.url);
      const type = res.headers.get('content-type')?.split(';')[0].trim() ?? '';
      if (!res.ok || !/^image\/(png|jpeg|gif|webp|svg\+xml|avif)$/.test(type)) throw new Error('not an image');
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > 512 * 1024) throw new Error('icon too large');
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { dataUrl: `data:${type};base64,${btoa(binary)}` };
    }

    default:
      throw new Error(`unknown request ${(request as { kind?: string })?.kind}`);
  }
}

// ---- run badge ----------------------------------------------------------------------------

/** chrome.action (MV3) or browser_action (Firefox MV2). */
type ActionApi = {
  setBadgeText(d: { text: string }): Promise<void>;
  setBadgeBackgroundColor(d: { color: string }): Promise<void>;
  setBadgeTextColor?(d: { color: string }): Promise<void>;
  setTitle(d: { title: string }): Promise<void>;
  getUserSettings?(): Promise<{ isOnToolbar?: boolean }>;
};
const actionApi = (): ActionApi | undefined =>
  ((browser as unknown as { action?: ActionApi; browserAction?: ActionApi }).action ??
    (browser as unknown as { browserAction?: ActionApi }).browserAction);

async function loadNotify(): Promise<NotifyState> {
  try {
    return readState((await browser.storage.local.get(NOTIFY_KEY))[NOTIFY_KEY]);
  } catch {
    return readState(null);
  }
}

/**
 * Every read-modify-write of the state runs in this queue, so two events never interleave. `fn` is
 * synchronous: no network inside the queue. Nothing is written (or redrawn) when nothing changed.
 */
let queue: Promise<unknown> = Promise.resolve();
function update(fn: (s: NotifyState) => NotifyState): Promise<NotifyState> {
  const run = queue.then(async () => {
    const prev = await loadNotify();
    const next = fn(prev);
    if (JSON.stringify(next) === JSON.stringify(prev)) return next;
    await browser.storage.local.set({ [NOTIFY_KEY]: next });
    await renderBadge(next);
    return next;
  });
  queue = run.catch(() => undefined);
  return run;
}

async function renderBadge(state: NotifyState): Promise<void> {
  const action = actionApi();
  if (!action) return;
  const { text, title } = badgeState(state);
  try {
    await action.setBadgeBackgroundColor({ color: BADGE_BG });
    await action.setBadgeTextColor?.({ color: BADGE_TEXT });
    await action.setBadgeText({ text });
    await action.setTitle({ title });
  } catch {
    /* badge APIs missing on this browser: nothing to draw */
  }
}

/** Chrome may clear alarms on restart and clears them on update: recreate a missing one. */
async function ensureAlarm(): Promise<void> {
  try {
    if (!(await browser.alarms.get(ALARM_NAME))) {
      await browser.alarms.create(ALARM_NAME, { periodInMinutes: POLL_MINUTES, delayInMinutes: 1 });
    }
  } catch {
    /* alarms unavailable */
  }
}

const FETCH_TIMEOUT_MS = 10_000;

async function fetchRuns(path: string): Promise<FetchResult> {
  const res = await fetch(`${API_BASE}${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  const ra = Number(res.headers.get('retry-after'));
  return { status: res.status, body: await readJson(res), retryAfter: Number.isFinite(ra) && ra > 0 ? ra : null };
}

/** One poll at a time per worker (a lock only; all state is in storage). */
let polling = false;

/**
 * Polls the current account when it is due (`immediate`: wallet-seen, popup open, Turn on, which
 * also wait FRESH_MS after any fetch). The slot is claimed in the queue (lastPollAt), the fetch runs
 * outside it, and the result is merged back in the queue.
 */
async function tick(immediate = false): Promise<void> {
  let account: string | null = null;
  let before: AccountState | undefined;
  // The lock is taken inside the queue, and only when a poll is due: a skipped tick blocks nothing.
  try {
    await update((s) => {
      if (polling) return s;
      const now = Date.now();
      account = due(s, now, immediate);
      if (!account) return s;
      polling = true;
      before = s.byAccount[account];
      return { ...s, lastPollAt: now };
    });
  } catch {
    if (before) polling = false; // storage failed after the claim
    return;
  }
  if (!account || !before) return;
  const acc = account as string;
  const start = before;
  try {
    const after = await pollAccount(acc, start, fetchRuns, Date.now, Math.random);
    await update((s) => mergePoll(s, acc, start, after));
  } finally {
    polling = false;
  }
}

async function handleNotify(request: BackgroundRequest | PopupRequest): Promise<unknown> {
  switch (request.kind) {
    case 'wallet-seen': {
      let pollNow = false;
      await update((s) => {
        const r = switchAccount(s, request.account, Date.now());
        pollNow = r.pollNow;
        return r.state;
      });
      if (pollNow) void tick(true);
      return null;
    }
    case 'notify-status': {
      const state = await loadNotify();
      let isOnToolbar: boolean | undefined;
      try {
        isOnToolbar = (await actionApi()?.getUserSettings?.())?.isOnToolbar;
      } catch {
        isOnToolbar = undefined;
      }
      return { showPinHint: wantsPinHint(state, isOnToolbar) } satisfies NotifyStatus;
    }
    case 'notify-pin-dismiss':
      await update((s) => ({ ...s, pinHintShown: true }));
      return null;
    case 'notify-refresh':
      await tick(true);
      return null;
    case 'notify-mark-read':
      await update((s) => (s.current && s.byAccount[s.current]
        ? { ...s, byAccount: { ...s.byAccount, [s.current]: markAllRead(s.byAccount[s.current]) } }
        : s));
      return null;
    case 'notify-stop':
      await update((s) => ({ ...s, disabled: true }));
      return null;
    case 'notify-start': {
      await update((s) => {
        const { disabled: _off, ...rest } = s;
        return rest;
      });
      void tick(true);
      return null;
    }
    default:
      throw new Error('unknown request');
  }
}

const X_ONLY = new Set(['wallet-seen', 'notify-status', 'notify-pin-dismiss']);
const POPUP_ONLY = new Set(['notify-refresh', 'notify-mark-read', 'notify-stop', 'notify-start']);

export default defineBackground(() => {
  const popupUrl = (browser.runtime.getURL as (p: string) => string)('/popup.html');

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const kind = (message as { kind?: unknown } | null)?.kind;
    let work: Promise<unknown>;
    if (typeof kind === 'string' && X_ONLY.has(kind)) {
      work = isXTopFrame(sender, browser.runtime.id) ? handleNotify(message as BackgroundRequest) : Promise.reject(new Error('not allowed'));
    } else if (typeof kind === 'string' && POPUP_ONLY.has(kind)) {
      work = isPopup(sender, browser.runtime.id, popupUrl) ? handleNotify(message as PopupRequest) : Promise.reject(new Error('not allowed'));
    } else {
      work = handle(message as BackgroundRequest);
    }
    work
      .then((result) => sendResponse(result ?? null))
      .catch((e: unknown) => sendResponse({ error: e instanceof Error ? e.message : String(e) }));
    // Keeps the message channel open for the async sendResponse above.
    return true;
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM_NAME) void tick();
  });
  const wake = () => {
    void ensureAlarm();
    void loadNotify().then(renderBadge);
  };
  // Badge text is not kept across browser restarts or updates; alarms may be cleared by either.
  browser.runtime.onStartup.addListener(wake);
  browser.runtime.onInstalled.addListener(wake);
  // A worker woken by a message or the alarm repairs a missing alarm and redraws, too.
  wake();
});
