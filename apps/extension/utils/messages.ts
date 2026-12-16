import { browser } from 'wxt/browser';
import type { CallGetResponse, CallPostResponse } from '@jebi/core';

/**
 * Content script <-> background worker contract.
 *
 * The content script runs on the x.com origin, so it cannot reach the calls API or the GIWA
 * RPC directly (CORS/CSP). The background worker owns the host permissions and does the
 * fetching. It never throws across the message boundary — failures come back as `{ error }`.
 */

export type BackgroundRequest =
  | { kind: 'resolve-tco'; url: string }
  | { kind: 'call-get'; shortId: string; qs?: string }
  | { kind: 'call-post'; shortId: string; qs: string; account: string }
  /** `fast`: GIWA only, ask the Flashblocks RPC (WXT_FLASHBLOCKS_RPC) instead; errors when unset. */
  | { kind: 'rpc'; method: string; params: unknown[]; chainId?: number; fast?: boolean }
  /** Any JEBI API path (`/api/...`). Never throws on non-2xx: the status comes back with the body. */
  | { kind: 'api'; method: 'GET' | 'POST' | 'DELETE'; path: string; body?: unknown }
  /** A card icon as a data: URL — X's CSP blocks most image hosts but allows data: images. */
  | { kind: 'icon'; url: string }
  /** The wallet address the content script sees (run badge). Accepted from x.com top frames only. */
  | { kind: 'wallet-seen'; account: string }
  /** Run badge state for the panel's Me tab: whether to show the one-time pin hint. x.com only. */
  | { kind: 'notify-status' }
  /** The pin hint was dismissed. x.com only. */
  | { kind: 'notify-pin-dismiss' };

/** Messages only the toolbar popup may send (the worker checks sender.url). */
export type PopupRequest =
  /** Poll now unless the last success is under a minute old or a backoff is running. */
  | { kind: 'notify-refresh' }
  | { kind: 'notify-mark-read' }
  | { kind: 'notify-stop' }
  | { kind: 'notify-start' };

export interface NotifyStatus { showPinHint: boolean }

export interface ApiResponse<T = unknown> {
  status: number;
  ok: boolean;
  body: T;
}

export interface BackgroundError {
  error: string;
}

export type BackgroundResult<T> = T | BackgroundError;

export function isBackgroundError(value: unknown): value is BackgroundError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as BackgroundError).error === 'string'
  );
}

async function send<T>(request: BackgroundRequest): Promise<BackgroundResult<T>> {
  // Reloading/updating the extension orphans content scripts already running in open
  // tabs — their runtime binding dies and sendMessage throws an opaque TypeError.
  if (!browser?.runtime?.id) {
    return { error: 'HEUNGBU was updated — refresh this page to reconnect.' };
  }
  try {
    return (await browser.runtime.sendMessage(request)) as BackgroundResult<T>;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return {
      error: /context invalidated|sendMessage/i.test(message)
        ? 'HEUNGBU was updated — refresh this page to reconnect.'
        : message,
    };
  }
}

export const resolveTco = (url: string) => send<{ finalUrl: string }>({ kind: 'resolve-tco', url });

/** `qs` carries flow stage selection (e.g. '?stage=1'); omit it for the first card. */
export const callGet = (shortId: string, qs?: string) =>
  send<CallGetResponse>({ kind: 'call-get', shortId, qs });

export const callPost = (shortId: string, qs: string, account: string) =>
  send<CallPostResponse>({ kind: 'call-post', shortId, qs, account });

/** JSON-RPC against GIWA Sepolia by default, or the given chain's public RPC. */
export const rpc = <T>(method: string, params: unknown[], chainId?: number, fast?: boolean) =>
  send<T>({ kind: 'rpc', method, params, chainId, ...(fast ? { fast } : {}) });

/** JEBI API request; `{ error }` only for transport failures, HTTP errors come back as `status`. */
export const api = <T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown) =>
  send<ApiResponse<T>>({ kind: 'api', method, path, body });

/** The API's own `{ error }` message from a failed response, or a generic one. */
export function apiError(res: ApiResponse<unknown>): string {
  const msg = (res.body as { error?: unknown } | null)?.error;
  return typeof msg === 'string' ? msg : `Request failed (${res.status})`;
}

/** Card icon as a data: URL, or `{ error }` (the caller falls back to the JEBI mark). */
export const iconData = (url: string) => send<{ dataUrl: string }>({ kind: 'icon', url });

/** Tells the worker which wallet is connected on x.com (fire and forget; the run badge follows it). */
export const walletSeen = (account: string) => void send<null>({ kind: 'wallet-seen', account });

export const notifyStatus = () => send<NotifyStatus>({ kind: 'notify-status' });

export const dismissPinHint = () => send<null>({ kind: 'notify-pin-dismiss' });

/** A card load failed because its creator deleted it (the API answers 410 "this card was deleted"). */
export const isDeletedCardError = (message: string): boolean => /card was deleted/i.test(message);

/** What a card slot shows when the card cannot be loaded. */
export function cardLoadMessage(message: string): string {
  return isDeletedCardError(message) ? 'This card was deleted by its creator. Transactions made with it before stay on chain.' : message;
}
