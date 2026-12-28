import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { resolveChoice, sortWallets, walletKind, type WalletInfo } from '../utils/wallets';

/**
 * Page-world half of the wallet bridge.
 *
 * Injected into the page by the content script so it can reach the wallets' providers, which are
 * invisible from the extension's isolated world. It discovers wallets over EIP-6963 (falling back
 * to `window.okxwallet` / `window.ethereum`), routes every request to the one the user chose, and
 * answers the `jebi-bridge-req` messages that `utils/bridge.ts` sends. It never touches the DOM.
 */

const GIWA_ID = 91342;

/** Chains a wallet may not know; Ethereum Sepolia ships with MetaMask. Kept in step with utils/chains.ts. */
const ADD_CHAIN_PARAMS: Record<number, unknown> = {
  [GIWA_ID]: {
    chainId: '0x164ce',
    chainName: 'GIWA Sepolia',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: ['https://sepolia-rpc.giwa.io/'],
    blockExplorerUrls: ['https://sepolia-explorer.giwa.io'],
  },
};

/** Read-only methods the content script may ask the wallet for (receipt fallback, balance, chain). */
const READ_METHODS = new Set(['eth_chainId', 'eth_accounts', 'eth_getBalance', 'eth_getTransactionReceipt', 'eth_getBlockByHash']);

const toHex = (n: number) => `0x${n.toString(16)}`;

interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (payload: unknown) => void): void;
  removeListener?(event: string, listener: (payload: unknown) => void): void;
  isMetaMask?: boolean;
  isOkxWallet?: boolean;
}

interface Eip6963Detail {
  info?: { uuid?: string; name?: string; icon?: string; rdns?: string };
  provider?: Eip1193Provider;
}

interface TxParams {
  to: string;
  data: string;
  value: string; // wei, decimal string
  chainId?: number; // defaults to GIWA Sepolia
  /** Gas limit as a hex quantity, estimated by the card runner; absent = the wallet estimates. */
  gas?: string;
}

/**
 * Every wallet we can talk to, by id. EIP-6963 announcements are the source of truth: with
 * several wallet extensions installed, `window.ethereum` belongs to whichever won the injection
 * race, so the user picks a wallet by name and every request goes to that provider only. When
 * nothing is announced (older wallets), `window.okxwallet` and `window.ethereum` are listed as
 * fallbacks.
 */
const wallets = new Map<string, { info: WalletInfo; provider: Eip1193Provider }>();
let chosen: string | null = null;

function remember(info: WalletInfo, provider: Eip1193Provider) {
  if (!wallets.has(info.id)) wallets.set(info.id, { info, provider });
}

function discover(): WalletInfo[] {
  // Announcements are dispatched synchronously per EIP-6963 — asking again catches late wallets.
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  if (![...wallets.keys()].some((id) => !id.startsWith('legacy:'))) {
    const w = window as unknown as { okxwallet?: Eip1193Provider; ethereum?: Eip1193Provider };
    if (w.okxwallet) remember({ id: 'legacy:okx', name: 'OKX Wallet', icon: '', rdns: 'com.okex.wallet', kind: 'okx' }, w.okxwallet);
    if (w.ethereum && w.ethereum !== w.okxwallet) {
      const name = w.ethereum.isOkxWallet ? 'OKX Wallet' : w.ethereum.isMetaMask ? 'MetaMask' : 'Browser wallet';
      remember({ id: 'legacy:ethereum', name, icon: '', rdns: 'legacy.ethereum', kind: walletKind('', name) }, w.ethereum);
    }
  } else {
    // Real announcements arrived: drop the window fallbacks so a wallet is never listed twice.
    for (const id of [...wallets.keys()]) if (id.startsWith('legacy:')) wallets.delete(id);
  }
  return sortWallets([...wallets.values()].map((w) => w.info));
}

/** The chosen provider, or the only one. Several and none chosen: the content script must ask. */
function pickProvider(): Eip1193Provider {
  const list = discover();
  const id = resolveChoice(list, chosen);
  if (!id) {
    if (!list.length) throw Object.assign(new Error('No wallet found. Install MetaMask or OKX Wallet.'), { code: -32050 });
    throw Object.assign(new Error('Choose a wallet first.'), { code: -32051 });
  }
  chosen = id;
  return wallets.get(id)!.provider;
}

/** Wallet events forwarded to the content script — from the chosen provider only. */
const forwarders = {
  accountsChanged: (payload: unknown) => window.postMessage({ source: 'jebi-bridge-evt', event: 'accountsChanged', payload }, '*'),
  chainChanged: (payload: unknown) => window.postMessage({ source: 'jebi-bridge-evt', event: 'chainChanged', payload }, '*'),
};
let subscribed: Eip1193Provider | null = null;
function subscribe(eth: Eip1193Provider) {
  if (subscribed === eth) return;
  if (subscribed?.removeListener) {
    subscribed.removeListener('accountsChanged', forwarders.accountsChanged);
    subscribed.removeListener('chainChanged', forwarders.chainChanged);
  }
  subscribed = eth;
  if (typeof eth.on !== 'function') return;
  eth.on('accountsChanged', forwarders.accountsChanged);
  eth.on('chainChanged', forwarders.chainChanged);
}

async function switchChain(eth: Eip1193Provider, chainId: number): Promise<true> {
  const hex = toHex(chainId);
  const current = (await eth.request({ method: 'eth_chainId' }).catch(() => null)) as string | null;
  if (current && parseInt(current, 16) === chainId) return true;
  try {
    await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
  } catch (e) {
    // 4902: chain unknown to the wallet — add it, which also switches to it.
    const add = ADD_CHAIN_PARAMS[chainId];
    if ((e as { code?: number })?.code === 4902 && add) {
      await eth.request({ method: 'wallet_addEthereumChain', params: [add] });
    } else throw e;
  }
  return true;
}

async function handle(method: string, params: unknown): Promise<unknown> {
  if (method === 'wallets') return discover();
  if (method === 'detect') return { any: discover().length > 0 };
  if (method === 'choose') {
    const { id } = (params ?? {}) as { id?: string | null };
    discover();
    if (id && !wallets.has(id)) throw new Error('That wallet is no longer available.');
    chosen = id ?? null;
    if (chosen) subscribe(wallets.get(chosen)!.provider);
    return chosen;
  }

  const eth = pickProvider();
  subscribe(eth);

  if (method === 'connect') {
    const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
    const [account] = accounts ?? [];
    if (!account) throw new Error('No account was shared by the wallet.');
    return account;
  }

  /** The connected account without prompting, or null. */
  if (method === 'accounts') {
    const accounts = (await eth.request({ method: 'eth_accounts' })) as string[];
    return accounts?.[0] ?? null;
  }

  if (method === 'chainId') {
    return parseInt((await eth.request({ method: 'eth_chainId' })) as string, 16);
  }

  if (method === 'ensureChain') return switchChain(eth, GIWA_ID);

  if (method === 'switchChain') return switchChain(eth, Number((params as { chainId: number }).chainId));

  if (method === 'disconnect') {
    // MetaMask supports revoking the site's account permission; older wallets just keep it.
    await eth
      .request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] })
      .catch(() => undefined);
    return true;
  }

  if (method === 'read') {
    const { method: rpcMethod, params: rpcParams } = params as { method: string; params?: unknown[] };
    if (!READ_METHODS.has(rpcMethod)) throw new Error(`read not allowed: ${rpcMethod}`);
    return eth.request({ method: rpcMethod, params: rpcParams ?? [] });
  }

  if (method === 'sendTx') {
    const { to, data, value, chainId = GIWA_ID, gas } = params as TxParams;
    const accounts = (await eth.request({ method: 'eth_accounts' })) as string[];
    const [from] = accounts ?? [];
    if (!from) throw new Error('Wallet is locked. Connect it and try again.');
    // Never send on the wrong chain: the user may have switched networks since the card did.
    await switchChain(eth, chainId);
    return eth.request({
      method: 'eth_sendTransaction',
      params: [
        {
          from,
          to,
          data,
          // The calls API returns wei as a decimal string; EIP-1193 wants hex quantity.
          value: '0x' + BigInt(value || '0').toString(16),
          chainId: toHex(chainId),
          ...(typeof gas === 'string' && /^0x[0-9a-fA-F]+$/.test(gas) ? { gas } : {}),
        },
      ],
    });
  }

  // ---- EIP-5792: one confirmation for several calls ----
  if (method === 'capabilities') {
    const { account, chainId } = params as { account: string; chainId: number };
    return eth.request({ method: 'wallet_getCapabilities', params: [account, [toHex(chainId)]] });
  }

  if (method === 'sendCalls') {
    const { chainId, request } = params as { chainId: number; request: Record<string, unknown> };
    await switchChain(eth, chainId);
    return eth.request({ method: 'wallet_sendCalls', params: [request] });
  }

  // ---- EIP-712: a sponsored call is a signature, never a transaction ----
  if (method === 'signTypedData') {
    const { account, json, chainId } = params as { account: string; json: string; chainId: number };
    // MetaMask rejects typed data whose domain chainId is not the active chain.
    await switchChain(eth, chainId);
    return eth.request({ method: 'eth_signTypedData_v4', params: [account, json] });
  }

  if (method === 'callsStatus') {
    const { id } = params as { id: string };
    return eth.request({ method: 'wallet_getCallsStatus', params: [id] });
  }

  throw new Error(`unknown method ${method}`);
}

export default defineUnlistedScript(() => {
  window.addEventListener('eip6963:announceProvider', (ev) => {
    const detail = (ev as CustomEvent<Eip6963Detail>).detail;
    const info = detail?.info;
    if (!detail?.provider || !info) return;
    const rdns = info.rdns ?? info.uuid ?? 'unknown';
    remember(
      { id: rdns, name: info.name ?? rdns, icon: typeof info.icon === 'string' && info.icon.startsWith('data:image/') ? info.icon : '', rdns, kind: walletKind(rdns, info.name) },
      detail.provider,
    );
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));

  window.addEventListener('message', async (ev: MessageEvent) => {
    const msg = ev.data as { source?: string; id?: number; method?: string; params?: unknown };
    if (ev.source !== window || msg?.source !== 'jebi-bridge-req') return;

    try {
      const result = await handle(msg.method as string, msg.params);
      window.postMessage({ source: 'jebi-bridge-res', id: msg.id, ok: true, result }, '*');
    } catch (e) {
      window.postMessage(
        {
          source: 'jebi-bridge-res',
          id: msg.id,
          ok: false,
          error: {
            code: (e as { code?: number })?.code,
            message: (e as Error)?.message ?? String(e),
          },
        },
        '*',
      );
    }
  });
});
