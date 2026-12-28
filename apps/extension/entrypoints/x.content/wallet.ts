import { useSyncExternalStore } from 'react';
import { browser } from 'wxt/browser';
import { toHexQuantity, type RpcRead, type TxPayload } from '@jebi/core';
import type { Hex } from 'viem';
import { callBridge, isWalletRequestPending, onBridgeEvent } from '../../utils/bridge';
import { isBackgroundError, rpc, walletSeen } from '../../utils/messages';
import { GIWA_ID } from '../../utils/chains';
import { waitForSealedReceipt, type ReceiptOutcome, type RpcReceipt } from '../../utils/flashblocks';
import { FLASHBLOCKS_ON, PAYMASTER_SERVICE_URL } from './config';
import {
  paymasterServiceFor, readCallsStatus, resolveChoice, sendCallsRequest, supportsAtomicBatch, type Call, type CallsOutcome, type WalletInfo,
} from '../../utils/wallets';

/**
 * One wallet for the whole content script: every timeline card, the tweet menu and the panel
 * read the same snapshot, so connecting in one place connects everywhere. All wallet calls go
 * through the page-world bridge (utils/bridge) — this module never sees a provider. Which wallet
 * (MetaMask, OKX Wallet, …) is the user's choice, remembered in extension storage; the page script
 * routes every request to it.
 */

export type WalletStatus = 'checking' | 'none' | 'disconnected' | 'connected';

export interface WalletSnapshot {
  status: WalletStatus;
  account: `0x${string}` | null;
  chainId: number | null;
  /** Installed wallets, MetaMask first, then OKX Wallet. */
  wallets: WalletInfo[];
  /** The chosen wallet's id (EIP-6963 rdns), or null while there is a choice to make. */
  chosen: string | null;
  /** Display name of the chosen wallet, e.g. "MetaMask". */
  walletName: string | null;
}

let snapshot: WalletSnapshot = { status: 'checking', account: null, chainId: null, wallets: [], chosen: null, walletName: null };
const listeners = new Set<() => void>();
let ready: Promise<boolean> = Promise.resolve(false);
let connecting: Promise<`0x${string}`> | null = null;

let lastSeen: string | null = null;

function set(patch: Partial<WalletSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach((l) => l());
  // The run badge follows the wallet connected here (connect, refresh and accountsChanged all land
  // in set). Once per address per page; the worker ignores a repeat of its current address.
  const account = snapshot.status === 'connected' ? snapshot.account?.toLowerCase() ?? null : null;
  if (account && account !== lastSeen) {
    lastSeen = account;
    walletSeen(account);
  }
}

export const getWallet = () => snapshot;

export function useWallet(): WalletSnapshot {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}

async function bridgeReady(): Promise<void> {
  if (!(await ready)) throw new Error('Wallet bridge failed to load. Reload the page.');
}

// ---- remembered choice (extension storage, so it survives reloads and applies on every tab) ----

const STORE_KEY = 'jebi.wallet';

async function loadChoice(): Promise<string | null> {
  try {
    const got = await browser.storage.local.get(STORE_KEY);
    return typeof got[STORE_KEY] === 'string' ? (got[STORE_KEY] as string) : null;
  } catch {
    return null;
  }
}

async function saveChoice(id: string | null): Promise<void> {
  try {
    if (id) await browser.storage.local.set({ [STORE_KEY]: id });
    else await browser.storage.local.remove(STORE_KEY);
  } catch {
    /* storage unavailable: the choice lasts for this page */
  }
}

// ---- the picker: any "Connect wallet" asks through here when there is a choice to make ----

export interface PickerRequest { wallets: WalletInfo[]; current: string | null; resolve: (id: string | null) => void }
let picker: PickerRequest | null = null;
const pickerListeners = new Set<() => void>();

export function usePicker(): PickerRequest | null {
  return useSyncExternalStore(
    (l) => {
      pickerListeners.add(l);
      return () => pickerListeners.delete(l);
    },
    () => picker,
  );
}

/** Opens the wallet picker; resolves with the chosen id, or null when dismissed. */
export function openPicker(): Promise<string | null> {
  return new Promise((resolve) => {
    picker?.resolve(null);
    picker = {
      wallets: snapshot.wallets,
      current: snapshot.chosen,
      resolve: (id) => {
        picker = null;
        pickerListeners.forEach((l) => l());
        resolve(id);
      },
    };
    pickerListeners.forEach((l) => l());
  });
}

async function listWallets(): Promise<WalletInfo[]> {
  const list = await callBridge<WalletInfo[]>('wallets', undefined, 5_000);
  set({ wallets: list });
  return list;
}

/** Makes `id` the wallet every request goes to, and remembers it. */
export async function chooseWallet(id: string): Promise<void> {
  await bridgeReady();
  await callBridge('choose', { id }, 5_000);
  await saveChoice(id);
  const info = snapshot.wallets.find((w) => w.id === id);
  set({ chosen: id, walletName: info?.name ?? null });
}

/** A wallet to talk to: the remembered or only one, else the user's pick. Throws 4001 when dismissed. */
async function ensureChosen(): Promise<string> {
  const list = await listWallets();
  if (!list.length) {
    set({ status: 'none' });
    throw Object.assign(new Error('No wallet found. Install MetaMask or OKX Wallet.'), { code: -32050 });
  }
  let id = resolveChoice(list, snapshot.chosen);
  if (!id) id = await openPicker();
  if (!id) throw Object.assign(new Error('User rejected the request: no wallet chosen.'), { code: 4001 });
  if (id !== snapshot.chosen) await chooseWallet(id);
  return id;
}

/** Reads the wallets without prompting: which are installed, the remembered choice, account, chain. */
export async function initWallet(pageScriptReady: Promise<boolean>): Promise<void> {
  ready = pageScriptReady;
  onBridgeEvent((event, payload) => {
    if (event === 'accountsChanged') {
      const account = (Array.isArray(payload) ? payload[0] : null) as `0x${string}` | null;
      set({ account: account ?? null, status: account ? 'connected' : 'disconnected' });
    } else if (event === 'chainChanged' && typeof payload === 'string') {
      set({ chainId: parseInt(payload, 16) });
    }
  });
  await refreshWallet();
}

export async function refreshWallet(): Promise<void> {
  try {
    await bridgeReady();
    const list = await listWallets();
    if (!list.length) {
      set({ status: 'none', account: null, chainId: null, chosen: null, walletName: null });
      return;
    }
    const id = resolveChoice(list, snapshot.chosen ?? (await loadChoice()));
    if (!id) {
      // Several wallets and no choice yet: the first "Connect wallet" asks.
      set({ status: 'disconnected', account: null, chainId: null });
      return;
    }
    if (id !== snapshot.chosen) await chooseWallet(id);
    const account = await readAccount();
    const chainId = await callBridge<number>('chainId', undefined, 10_000).catch(() => null);
    set({ status: account ? 'connected' : 'disconnected', account, chainId });
  } catch {
    set({ status: 'none', account: null, chainId: null });
  }
}

function readAccount() {
  return callBridge<`0x${string}` | null>('accounts', undefined, 10_000);
}

export class WalletConnectionPendingError extends Error {
  constructor(cause: unknown) {
    super('Open your wallet and finish or cancel the existing connection request for x.com, then try again.', { cause });
  }
}

/** Cards and the panel share one connection request per tab. */
export function connectWallet(): Promise<`0x${string}`> {
  connecting ??= connectChosenWallet().finally(() => { connecting = null; });
  return connecting;
}

async function connectChosenWallet(): Promise<`0x${string}`> {
  await bridgeReady();
  await ensureChosen();
  let account = await readAccount().catch(() => null);
  if (!account) {
    try {
      account = await callBridge<`0x${string}`>('connect');
    } catch (err) {
      if (!isWalletRequestPending(err)) throw err;
      // Another tab's approval may have settled since the wallet reported it as pending.
      account = await readAccount().catch(() => null);
      if (!account) throw new WalletConnectionPendingError(err);
    }
  }
  const chainId = await callBridge<number>('chainId', undefined, 10_000).catch(() => null);
  set({ status: 'connected', account, chainId });
  return account;
}

/** Switches to another installed wallet (Me tab, picker): connects with it right away. */
export async function switchWallet(): Promise<void> {
  await listWallets();
  const id = await openPicker();
  if (!id || id === snapshot.chosen) return;
  await chooseWallet(id);
  set({ status: 'disconnected', account: null, chainId: null });
  await connectWallet();
}

export async function disconnectWallet(): Promise<void> {
  await bridgeReady();
  await callBridge('disconnect').catch(() => undefined);
  set({ status: 'disconnected', account: null });
}

// ---- EIP-5792: one confirmation for several calls ----

const capsCache = new Map<string, Promise<unknown>>();

/** wallet_getCapabilities for the chosen wallet, account and chain (cached); null on any error. */
function capabilities(account: string, chainId: number): Promise<unknown> {
  const key = `${snapshot.chosen}:${account.toLowerCase()}:${chainId}`;
  let hit = capsCache.get(key);
  if (!hit) {
    hit = bridgeReady()
      .then(() => callBridge('capabilities', { account, chainId }, 15_000))
      .catch(() => null);
    capsCache.set(key, hit);
  }
  return hit;
}

/**
 * Whether the chosen wallet can send an atomic batch for this account on this chain
 * (wallet_getCapabilities). Any error — method missing, wallet locked — means no.
 */
export function atomicBatchSupported(account: string, chainId: number): Promise<boolean> {
  return capabilities(account, chainId).then((caps) => supportsAtomicBatch(caps, chainId));
}

/** The paymaster URL for wallet_sendCalls (WXT_PAYMASTER_SERVICE_URL + wallet support), or undefined. */
export async function paymasterFor(account: string, chainId: number): Promise<string | undefined> {
  if (!PAYMASTER_SERVICE_URL) return undefined;
  return paymasterServiceFor(await capabilities(account, chainId), chainId, PAYMASTER_SERVICE_URL);
}

/** wallet_sendCalls (v2, atomicRequired) on `chainId`; returns the batch id. */
export async function sendCalls(chainId: number, calls: Call[]): Promise<string> {
  await bridgeReady();
  const from = snapshot.account;
  if (!from) throw new Error('Wallet is locked. Connect it and try again.');
  const paymaster = await paymasterFor(from, chainId);
  const res = await callBridge<string | { id?: string }>('sendCalls', { chainId, request: sendCallsRequest(from, chainId, calls, paymaster) });
  set({ chainId });
  const id = typeof res === 'string' ? res : res?.id;
  if (!id) throw new Error('The wallet did not return a batch id.');
  return id;
}

const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls wallet_getCallsStatus until the batch is final (three minutes at most). */
export async function waitForCalls(id: string, pollMs = 1_500, tries = 120): Promise<CallsOutcome> {
  for (let i = 0; i < tries; i++) {
    const res = await callBridge('callsStatus', { id }, 15_000).catch(() => null);
    const out = readCallsStatus(res);
    if (out.state !== 'pending') return out;
    await sleepMs(pollMs);
  }
  return { state: 'failed', reason: 'Timed out waiting for the batch to confirm.' };
}

/**
 * EIP-712 signature (eth_signTypedData_v4) from the chosen wallet for `account`. `json` is the
 * serialised typed data (utils/sponsor). The page script switches to the domain's chain first —
 * MetaMask refuses a domain chainId other than the active one. No transaction is sent.
 */
export async function signTypedData(account: string, json: string, chainId: number): Promise<`0x${string}`> {
  await bridgeReady();
  const sig = await callBridge<string>('signTypedData', { account, json, chainId }, 300_000);
  set({ chainId });
  if (typeof sig !== 'string' || !/^0x[0-9a-fA-F]+$/.test(sig)) throw new Error('The wallet did not return a signature.');
  return sig as `0x${string}`;
}

/** Switches (or adds, on 4902) the wallet's network. */
export async function switchChain(chainId: number): Promise<void> {
  await bridgeReady();
  await callBridge('switchChain', { chainId });
  set({ chainId });
}

/**
 * Hands one transaction to the wallet, on its chain. Returns the hash. `gas`: an explicit limit
 * (the runner's own estimate plus a margin); without it the wallet estimates.
 */
export async function sendTx(tx: TxPayload, chainId: number = tx.chainId ?? GIWA_ID, gas?: bigint): Promise<string> {
  await bridgeReady();
  const hash = await callBridge<string>('sendTx', {
    to: tx.to, data: tx.data, value: tx.value, chainId, ...(gas ? { gas: toHexQuantity(gas) } : {}),
  });
  set({ chainId });
  return hash;
}

/** A JSON-RPC read on `chainId` through the background worker's public RPC (throws on error). */
export function rpcRead(chainId: number): RpcRead {
  return async (method, params) => {
    const res = await rpc<unknown>(method, params, chainId);
    if (isBackgroundError(res)) throw new Error(res.error);
    return res;
  };
}

/** Native balance on a chain, via the public RPC; null if it could not be read. */
export async function balanceOf(address: string, chainId: number): Promise<bigint | null> {
  const res = await rpc<string>('eth_getBalance', [address, 'latest'], chainId);
  if (isBackgroundError(res) || typeof res !== 'string') return null;
  try {
    return BigInt(res);
  } catch {
    return null;
  }
}

/** ERC-20 `balanceOf(address)` through the background RPC; null when it cannot be read. */
export async function tokenBalanceOf(address: string, token: string, chainId: number): Promise<bigint | null> {
  const data = `0x70a08231${address.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
  const res = await rpc<string>('eth_call', [{ to: token, data }, 'latest'], chainId);
  if (isBackgroundError(res) || typeof res !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(res)) return null;
  try {
    return BigInt(res);
  } catch {
    return null;
  }
}

/** Read the canonical RPC, or the wallet's RPC if it is on the right chain. */
async function readReceiptRpc<T>(method: string, params: unknown[], chainId: number): Promise<T | null> {
  const result = await rpc<T | null>(method, params, chainId);
  if (!isBackgroundError(result)) return result;
  if (snapshot.chainId === chainId) {
    return callBridge<T | null>('read', { method, params }, 10_000);
  }
  throw new Error(result.error);
}

/** Follows the exact block hash of the receipt before confirming any transaction. */
export function waitForReceipt(hash: string, chainId: number, onPreconfirmed?: () => void): Promise<ReceiptOutcome> {
  return waitForSealedReceipt(hash as Hex, {
    getTransactionReceipt: ({ hash }) => readReceiptRpc<RpcReceipt>('eth_getTransactionReceipt', [hash], chainId),
    getBlock: async ({ blockHash }) => {
      const block = await readReceiptRpc<{ hash: Hex }>('eth_getBlockByHash', [blockHash, false], chainId);
      return block?.hash?.toLowerCase() === blockHash.toLowerCase() ? block : null;
    },
  }, {
    onPreconfirmed,
    ...(FLASHBLOCKS_ON && chainId === GIWA_ID ? {
      fast: async () => {
        const result = await rpc<RpcReceipt | null>('eth_getTransactionReceipt', [hash], GIWA_ID, true);
        return isBackgroundError(result) ? null : result;
      },
    } : {}),
  });
}

/** Raised before the wallet opens when the GIWA balance cannot cover a transfer. */
export class InsufficientFundsError extends Error {
  constructor(chainId: number) {
    super(`insufficient funds on chain ${chainId}`);
    this.name = 'InsufficientFundsError';
  }
}

/**
 * The tip / Send path: a plain ETH transfer on GIWA Sepolia (built by @jebi/core's
 * buildTransferTx, the same as the original MOI tip), after connecting if needed, switching to
 * GIWA and checking the balance; then followed to a receipt. `onHash` fires once broadcast.
 */
export async function transferOnGiwa(
  tx: TxPayload, onHash?: (hash: string) => void, onPreconfirmed?: (hash: string) => void,
): Promise<{ hash: string; outcome: ReceiptOutcome }> {
  const account = snapshot.status === 'connected' && snapshot.account ? snapshot.account : await connectWallet();
  const balance = await balanceOf(account, GIWA_ID);
  if (balance !== null && balance < BigInt(tx.value)) throw new InsufficientFundsError(GIWA_ID);
  await switchChain(GIWA_ID);
  const hash = await sendTx(tx, GIWA_ID);
  onHash?.(hash);
  return { hash, outcome: await waitForReceipt(hash, GIWA_ID, () => onPreconfirmed?.(hash)) };
}
