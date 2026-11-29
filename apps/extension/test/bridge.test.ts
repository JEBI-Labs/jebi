import { describe, it, expect, afterEach } from 'vitest';
import { callBridge, onBridgeEvent } from '../utils/bridge';

interface BridgeRequest {
  source: string;
  id: number;
  method: string;
  params?: unknown;
}

/** Stands in for the injected page script: answers `jebi-bridge-req` on the same window. */
let stopResponder: (() => void) | undefined;

function respondTo(handle: (req: BridgeRequest) => void) {
  const listener = (ev: MessageEvent) => {
    const msg = ev.data as BridgeRequest | undefined;
    if (msg?.source === 'jebi-bridge-req') handle(msg);
  };
  window.addEventListener('message', listener);
  stopResponder = () => window.removeEventListener('message', listener);
}

function reply(id: number, body: Record<string, unknown>) {
  window.postMessage({ source: 'jebi-bridge-res', id, ...body }, '*');
}

/** postMessage is queued as a task, so give the loop a few turns to drain it. */
async function until(predicate: () => boolean) {
  for (let i = 0; i < 50 && !predicate(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (!predicate()) throw new Error('condition never became true');
}

afterEach(() => {
  stopResponder?.();
  stopResponder = undefined;
});

describe('callBridge', () => {
  it('resolves with the result the page script sends back', async () => {
    respondTo((req) => reply(req.id, { ok: true, result: '0x1111111111111111111111111111111111111111' }));
    await expect(callBridge('connect')).resolves.toBe('0x1111111111111111111111111111111111111111');
  });

  it('rejects with the message and preserves the EIP-1193 error code', async () => {
    respondTo((req) => reply(req.id, { ok: false, error: { code: 4001, message: 'User rejected the request.' } }));

    const err = await callBridge('sendTx', { to: '0x0' }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('User rejected the request.');
    expect((err as { code?: number }).code).toBe(4001);
  });

  it('keeps concurrent calls isolated when responses arrive out of order', async () => {
    const seen: BridgeRequest[] = [];
    respondTo((req) => void seen.push(req));

    const connect = callBridge('connect');
    const ensureChain = callBridge('ensureChain');
    await until(() => seen.length === 2);
    expect(seen[0].id).not.toBe(seen[1].id);

    // Answer the second request first — each promise must still pick its own reply.
    reply(seen[1].id, { ok: true, result: true });
    reply(seen[0].id, { ok: true, result: '0xaccount' });

    await expect(connect).resolves.toBe('0xaccount');
    await expect(ensureChain).resolves.toBe(true);
  });

  it('rejects when the page script never answers', async () => {
    await expect(callBridge('connect', undefined, 10)).rejects.toThrow(/did not respond/i);
  });
});

describe('onBridgeEvent', () => {
  it('delivers wallet events and stops after unsubscribe', async () => {
    const seen: Array<[string, unknown]> = [];
    const off = onBridgeEvent((event, payload) => seen.push([event, payload]));
    window.postMessage({ source: 'jebi-bridge-evt', event: 'chainChanged', payload: '0xaa36a7' }, '*');
    window.postMessage({ source: 'something-else', event: 'chainChanged', payload: '0x1' }, '*');
    await until(() => seen.length === 1);
    off();
    window.postMessage({ source: 'jebi-bridge-evt', event: 'accountsChanged', payload: [] }, '*');
    await new Promise((r) => setTimeout(r, 10));
    expect(seen).toEqual([['chainChanged', '0xaa36a7']]);
  });
});
