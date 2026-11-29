import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import type { BackgroundRequest } from '../utils/messages';
import { GIWA_ID, RPC_URLS } from '../utils/chains';
import { DEFAULT_API_BASE } from '../utils/hosts';
import { flashblocksRpc } from '../utils/flashblocks';

/**
 * Network relay for the content script.
 *
 * Everything that needs a host permission lives here: the JEBI API, the GIWA and Sepolia RPCs, and
 * unwrapping t.co redirects. Handlers never throw across the message boundary — errors are
 * returned as `{ error }` so the card can render them.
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

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    handle(message as BackgroundRequest)
      .then((result) => sendResponse(result ?? null))
      .catch((e: unknown) => sendResponse({ error: e instanceof Error ? e.message : String(e) }));
    // Keeps the message channel open for the async sendResponse above.
    return true;
  });
});
