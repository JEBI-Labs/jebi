/**
 * Pure logic for wallet choice (EIP-6963) and one-confirmation chain calls (EIP-5792).
 * Shared by the page-world script (entrypoints/injected.ts), the content script and the tests.
 */

// ---- wallet discovery -------------------------------------------------------------------

/** What the page script tells the content script about one wallet (no provider object crosses). */
export interface WalletInfo {
  /** Stable key for remembering the choice: the EIP-6963 rdns, or a `legacy:*` id for window globals. */
  id: string;
  name: string;
  /** data: URI from the announcement; empty for legacy globals. */
  icon: string;
  rdns: string;
  kind: 'metamask' | 'okx' | 'other';
}

export const METAMASK_RDNS = ['io.metamask', 'io.metamask.flask', 'io.metamask.mobile'];
export const OKX_RDNS = ['com.okex.wallet', 'com.okx.wallet'];

export const INSTALL_LINKS = [
  { label: 'Install MetaMask', href: 'https://metamask.io/download' },
  { label: 'Install OKX Wallet', href: 'https://www.okx.com/web3' },
] as const;

export function walletKind(rdns: string, name = ''): WalletInfo['kind'] {
  if (METAMASK_RDNS.includes(rdns) || /^metamask/i.test(name)) return 'metamask';
  if (OKX_RDNS.includes(rdns) || /^okx/i.test(name)) return 'okx';
  return 'other';
}

/** MetaMask first, then OKX Wallet, then the rest by name; one entry per id. */
export function sortWallets(list: WalletInfo[]): WalletInfo[] {
  const rank = { metamask: 0, okx: 1, other: 2 } as const;
  const seen = new Set<string>();
  return list
    .filter((w) => (seen.has(w.id) ? false : (seen.add(w.id), true)))
    .sort((a, b) => rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name));
}

/**
 * Which wallet to use without asking: the remembered one when it is still installed, else the
 * only one; null means "ask" (several, none remembered) or "none installed" (empty list).
 */
export function resolveChoice(wallets: WalletInfo[], remembered: string | null | undefined): string | null {
  if (remembered && wallets.some((w) => w.id === remembered)) return remembered;
  return wallets.length === 1 ? wallets[0].id : null;
}

// ---- EIP-5792 capabilities --------------------------------------------------------------

const hex = (n: number) => `0x${n.toString(16)}`;

/**
 * Whether `wallet_getCapabilities` says the wallet can send an atomic batch on this chain.
 * v2 (EIP-5792 final): `{ "0x164ce": { atomic: { status: "supported" | "ready" | "unsupported" } } }`.
 * Earlier drafts: `{ "0x164ce": { atomicBatch: { supported: true } } }`. Some wallets key by decimal
 * id or answer for "0x0" (all chains). Anything else — including an error — means no.
 */
export function supportsAtomicBatch(caps: unknown, chainId: number): boolean {
  if (!caps || typeof caps !== 'object') return false;
  const table = caps as Record<string, unknown>;
  const entry = (table[hex(chainId)] ?? table[String(chainId)] ?? table[hex(chainId).toUpperCase().replace('0X', '0x')] ?? table['0x0']) as
    | { atomic?: { status?: unknown }; atomicBatch?: { supported?: unknown } }
    | undefined;
  if (!entry || typeof entry !== 'object') return false;
  const status = entry.atomic?.status;
  if (status === 'supported' || status === 'ready') return true;
  return entry.atomicBatch?.supported === true;
}

/**
 * Whether the capabilities answer offers an ERC-7677 paymaster service on this chain
 * (`{ "0x164ce": { paymasterService: { supported: true } } }`). Same rule as the site.
 */
export function supportsPaymasterService(caps: unknown, chainId: number): boolean {
  if (!caps || typeof caps !== 'object') return false;
  const table = caps as Record<string, unknown>;
  const key = Object.keys(table).find((k) => k.toLowerCase() === hex(chainId)) ?? (String(chainId) in table ? String(chainId) : '0x0');
  const entry = table[key] as { paymasterService?: { supported?: unknown } } | undefined;
  return !!entry && typeof entry === 'object' && entry.paymasterService?.supported === true;
}

/**
 * The paymaster URL to pass in wallet_sendCalls, or undefined: needs WXT_PAYMASTER_SERVICE_URL
 * (the build's mirror of the site's NEXT_PUBLIC_PAYMASTER_SERVICE_URL; off when unset) and a
 * wallet that advertises paymasterService for the chain.
 */
export function paymasterServiceFor(caps: unknown, chainId: number, url: string | undefined): string | undefined {
  const u = url?.trim();
  if (!u || !/^https?:\/\//.test(u)) return undefined;
  return supportsPaymasterService(caps, chainId) ? u : undefined;
}

// ---- grouping and flattening ------------------------------------------------------------

/**
 * The stages that can go in one batch from `current`: it and every following stage on the same
 * chain, up to the first stage on another chain (that one runs alone, after the cross-chain wait).
 */
export function batchGroup(stages: Array<{ chainId: number }>, current: number): number[] {
  const first = stages[current];
  if (!first) return [current];
  const out: number[] = [];
  for (let i = current; i < stages.length && stages[i].chainId === first.chainId; i++) out.push(i);
  return out;
}

export interface Call { to: `0x${string}`; data: `0x${string}`; value: `0x${string}` }

interface TxLike { to: `0x${string}`; data: `0x${string}`; value: string }

/** Approvals then the call, for each stage in order, as EIP-5792 calls (value as hex quantity). */
export function flattenCalls(payloads: Array<{ approvals?: TxLike[]; transaction: TxLike }>): Call[] {
  return payloads.flatMap((p) => [...(p.approvals ?? []), p.transaction]).map((tx) => ({
    to: tx.to,
    data: (tx.data || '0x') as `0x${string}`,
    value: `0x${BigInt(tx.value || '0').toString(16)}` as `0x${string}`,
  }));
}

/** The wallet_sendCalls request (EIP-5792 v2) for one atomic batch. */
export function sendCallsRequest(from: string, chainId: number, calls: Call[], paymasterUrl?: string) {
  const base = { version: '2.0.0', from, chainId: hex(chainId), atomicRequired: true, calls };
  return paymasterUrl ? { ...base, capabilities: { paymasterService: { url: paymasterUrl } } } : base;
}

export type CallsOutcome =
  | { state: 'pending' }
  | { state: 'success'; txHash: string }
  | { state: 'failed'; txHash?: string; reason: string };

/**
 * Reads a `wallet_getCallsStatus` answer. v2 uses numeric codes (1xx pending, 200 confirmed,
 * 4xx/5xx/6xx failed or reverted); drafts used "PENDING" / "CONFIRMED". The hash is the last
 * receipt's (an atomic 7702 batch has exactly one).
 */
export function readCallsStatus(res: unknown): CallsOutcome {
  const r = (res ?? {}) as { status?: unknown; receipts?: Array<{ transactionHash?: string; status?: string }> };
  const receipts = Array.isArray(r.receipts) ? r.receipts : [];
  const txHash = receipts.length ? receipts[receipts.length - 1].transactionHash : undefined;
  const s = r.status;
  const confirmed = s === 200 || s === 'CONFIRMED' || s === 'confirmed';
  const pending = (typeof s === 'number' && s >= 100 && s < 200) || s === 'PENDING' || s === 'pending';
  if (pending) return { state: 'pending' };
  if (confirmed) {
    if (receipts.some((x) => x.status === '0x0')) return { state: 'failed', txHash, reason: 'The batch reverted on-chain.' };
    return txHash ? { state: 'success', txHash } : { state: 'failed', reason: 'The wallet reported no transaction.' };
  }
  if (typeof s === 'number' && s >= 400) {
    return { state: 'failed', txHash, reason: s >= 500 ? 'The batch reverted on-chain.' : 'The wallet did not submit the batch.' };
  }
  return { state: 'pending' };
}

/**
 * Whether a wallet_sendCalls error happened before anything was submitted, so the card can fall
 * back to one transaction at a time: method missing or unsupported (4200, -32601, EIP-5792 57xx),
 * invalid params from an older draft (-32602), or a message saying so. A user rejection (4001) is
 * not a fallback — it resets silently.
 */
export function isBatchUnavailable(err: unknown): boolean {
  const code = (err as { code?: number })?.code;
  if (code === 4001) return false;
  if (code === 4200 || code === -32601 || code === -32602 || code === 4100 || (typeof code === 'number' && code >= 5700 && code <= 5799)) return true;
  const msg = err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err);
  return /not supported|unsupported|does not exist|not available|unknown method|method not found/i.test(msg);
}

/** Body for POST /api/points/claim covering several stages of one batch (tolerant of both API shapes). */
export function claimBody(shortId: string, txHash: string, stages: number[] | undefined) {
  if (!stages || stages.length === 0) return { shortId, txHash };
  return stages.length === 1 ? { shortId, txHash, stage: stages[0] } : { shortId, txHash, stage: stages[0], stages };
}
