/**
 * Content-script half of the wallet bridge.
 *
 * The content script runs in an isolated world and cannot see `window.ethereum`, so every
 * wallet call is forwarded to `entrypoints/injected.ts` (page world) over window.postMessage.
 * Each request carries a unique id and the matching response is routed back to its own promise.
 */

export const BRIDGE_REQ = 'jebi-bridge-req';
export const BRIDGE_RES = 'jebi-bridge-res';

export const BRIDGE_EVT = 'jebi-bridge-evt';

export type BridgeMethod =
  | 'detect'
  | 'connect'
  | 'accounts'
  | 'chainId'
  | 'ensureChain'
  | 'switchChain'
  | 'sendTx'
  | 'read'
  | 'disconnect'
  | 'wallets'
  | 'choose'
  | 'capabilities'
  | 'sendCalls'
  | 'callsStatus'
  | 'signTypedData';

/** Page-script error codes: no wallet installed / several and none chosen yet. */
export const NO_WALLET = -32050;
export const CHOOSE_WALLET = -32051;

export interface BridgeErrorPayload {
  code?: number;
  message: string;
}

interface BridgeResponse {
  source: typeof BRIDGE_RES;
  id: number;
  ok: boolean;
  result?: unknown;
  error?: BridgeErrorPayload;
}

/** Error thrown when the page script reports a failure; `code` carries the EIP-1193 code. */
export class BridgeError extends Error {
  code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.name = 'BridgeError';
    this.code = code;
  }
}

let nextId = 0;

export function callBridge<T = unknown>(
  method: BridgeMethod,
  params?: unknown,
  timeoutMs = 120_000,
): Promise<T> {
  const id = ++nextId;

  return new Promise<T>((resolve, reject) => {
    const settle = () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
    };

    const onMessage = (ev: MessageEvent) => {
      // jsdom leaves `source` null; a real browser sets it, and anything from another
      // window (an ad iframe, say) must not be able to answer on the wallet's behalf.
      if (ev.source && ev.source !== window) return;
      const msg = ev.data as BridgeResponse | undefined;
      if (msg?.source !== BRIDGE_RES || msg.id !== id) return;

      settle();
      if (msg.ok) resolve(msg.result as T);
      else reject(new BridgeError(msg.error?.message ?? 'Wallet request failed', msg.error?.code));
    };

    // The wallet popup can sit unanswered for a long time, hence the generous default.
    const timer = setTimeout(() => {
      settle();
      reject(new BridgeError(`Wallet did not respond to "${method}" in time.`));
    }, timeoutMs);

    window.addEventListener('message', onMessage);
    window.postMessage({ source: BRIDGE_REQ, id, method, params }, '*');
  });
}

/** EIP-1193 rejection (4001) or a provider that only says so in the message. */
export function isUserRejection(err: unknown): boolean {
  if ((err as { code?: number })?.code === 4001) return true;
  const message = err instanceof Error ? err.message : String(err);
  return /user rejected|user denied/i.test(message);
}

/** Wallets may report a pending approval by code or only in the message. */
export function isWalletRequestPending(err: unknown): boolean {
  if ((err as { code?: number })?.code === -32002) return true;
  const message = err instanceof Error ? err.message : String(err);
  return /(?:wallet_requestPermissions|eth_requestAccounts).*already pending/i.test(message);
}

/** Wallet events (`accountsChanged`, `chainChanged`) forwarded by the page script. Returns an unsubscribe. */
export function onBridgeEvent(listener: (event: string, payload: unknown) => void): () => void {
  const onMessage = (ev: MessageEvent) => {
    if (ev.source && ev.source !== window) return;
    const msg = ev.data as { source?: string; event?: string; payload?: unknown } | undefined;
    if (msg?.source !== BRIDGE_EVT || typeof msg.event !== 'string') return;
    listener(msg.event, msg.payload);
  };
  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}
