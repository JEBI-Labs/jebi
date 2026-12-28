import { beforeEach, describe, expect, it, vi } from 'vitest';

const { callBridge } = vi.hoisted(() => ({ callBridge: vi.fn() }));

vi.mock('../utils/bridge', async (importOriginal) => ({
  ...await importOriginal<typeof import('../utils/bridge')>(),
  callBridge,
}));

vi.mock('wxt/browser', () => ({
  browser: { storage: { local: { set: vi.fn(), get: vi.fn(async () => ({})) } } },
}));

vi.mock('../utils/messages', () => ({ walletSeen: vi.fn() }));

const account = '0x1111111111111111111111111111111111111111';
const wallet = { id: 'io.metamask', rdns: 'io.metamask', name: 'MetaMask', icon: '', kind: 'metamask' };

describe('connectWallet', () => {
  beforeEach(() => {
    vi.resetModules();
    callBridge.mockReset();
  });

  async function setup(respond: (method: string) => unknown) {
    callBridge.mockImplementation(async (method: string) => {
      if (method === 'wallets') return [wallet];
      if (method === 'choose') return wallet.id;
      if (method === 'chainId') return 91342;
      return respond(method);
    });
    const store = await import('../entrypoints/x.content/wallet');
    await store.initWallet(Promise.resolve(true));
    callBridge.mockClear();
    return store;
  }

  it('shares a single approval when the Me tab and a card connect at the same time', async () => {
    const store = await setup((method) => method === 'connect' ? account : null);

    await expect(Promise.all([store.connectWallet(), store.connectWallet()])).resolves.toEqual([account, account]);
    expect(callBridge.mock.calls.filter(([method]) => method === 'connect')).toHaveLength(1);
    expect(store.getWallet()).toMatchObject({ status: 'connected', account });
  });

  it('uses an already authorized account without prompting', async () => {
    let authorized = false;
    const store = await setup((method) => method === 'accounts' && authorized ? account : null);
    authorized = true;

    await expect(store.connectWallet()).resolves.toBe(account);
    expect(callBridge.mock.calls.some(([method]) => method === 'connect')).toBe(false);
  });

  it('recognizes a pending approval and permits retry after it is handled', async () => {
    let hasApproval = false;
    const store = await setup((method) => {
      if (method === 'connect') {
        throw new Error("Request of type 'wallet_requestPermissions' already pending for origin https://x.com. Please wait.");
      }
      return method === 'accounts' && hasApproval ? account : null;
    });

    await expect(store.connectWallet()).rejects.toBeInstanceOf(store.WalletConnectionPendingError);
    expect(store.getWallet().status).toBe('disconnected');
    hasApproval = true;

    await expect(store.connectWallet()).resolves.toBe(account);
    expect(callBridge.mock.calls.filter(([method]) => method === 'connect')).toHaveLength(1);
  });

  it('rechecks the authorized account when an approval from another tab just settled', async () => {
    let hasApproval = false;
    const store = await setup((method) => {
      if (method === 'connect') {
        hasApproval = true;
        throw Object.assign(new Error('Resource unavailable'), { code: -32002 });
      }
      return method === 'accounts' && hasApproval ? account : null;
    });

    await expect(store.connectWallet()).resolves.toBe(account);
    expect(store.getWallet().status).toBe('connected');
  });
});
