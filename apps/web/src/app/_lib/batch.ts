/**
 * One confirmation for a chain call: pure helpers for EIP-5792 (wallet_getCapabilities,
 * wallet_sendCalls, wallet_getCallsStatus). The extension has the same logic in
 * apps/extension/utils/wallets.ts; keep the two in step.
 */
import type { TxPayload } from "@jebi/core";

const hex = (n: number) => `0x${n.toString(16)}`;

/**
 * Whether a wallet_getCapabilities answer says the wallet can send an atomic batch on this chain.
 * EIP-5792 v2: `{ "0x164ce": { atomic: { status: "supported" | "ready" | "unsupported" } } }`.
 * Earlier drafts: `{ "0x164ce": { atomicBatch: { supported: true } } }`. Some wallets key by the
 * decimal id or answer under "0x0" (all chains). Anything else means no.
 */
export function supportsAtomicBatch(caps: unknown, chainId: number): boolean {
  if (!caps || typeof caps !== "object") return false;
  const table = caps as Record<string, unknown>;
  const key = Object.keys(table).find((k) => k.toLowerCase() === hex(chainId)) ?? (String(chainId) in table ? String(chainId) : "0x0");
  const entry = table[key] as { atomic?: { status?: unknown }; atomicBatch?: { supported?: unknown } } | undefined;
  if (!entry || typeof entry !== "object") return false;
  const status = entry.atomic?.status;
  if (status === "supported" || status === "ready") return true;
  return entry.atomicBatch?.supported === true;
}

/**
 * The stages one batch can cover from `current`: it and every following stage on the same chain,
 * up to the first stage on another chain (that one runs on its own, after the cross-chain wait).
 */
export function batchGroup(stages: ReadonlyArray<{ chainId: number }> | undefined, current: number): number[] {
  const first = stages?.[current];
  if (!stages || !first) return [current];
  const out: number[] = [];
  for (let i = current; i < stages.length && stages[i].chainId === first.chainId; i++) out.push(i);
  return out;
}

export interface BatchCall { to: `0x${string}`; data: `0x${string}`; value: `0x${string}` }

/** Approvals then the call, for each stage in order, as EIP-5792 calls (value as a hex quantity). */
export function flattenCalls(payloads: ReadonlyArray<{ approvals?: TxPayload[]; transaction: TxPayload }>): BatchCall[] {
  return payloads.flatMap((p) => [...(p.approvals ?? []), p.transaction]).map((tx) => ({
    to: tx.to,
    data: tx.data && (tx.data as string) !== "" ? tx.data : "0x",
    value: `0x${BigInt(tx.value || "0").toString(16)}` as `0x${string}`,
  }));
}

/**
 * The wallet_sendCalls parameter (EIP-5792 v2) for one atomic batch. With `paymasterUrl` (only
 * passed when the wallet advertised paymasterService for the chain) it asks the wallet to get its
 * gas paid by that ERC-7677 service.
 */
export function sendCallsRequest(from: string, chainId: number, calls: BatchCall[], paymasterUrl?: string) {
  const base = { version: "2.0.0", from, chainId: hex(chainId), atomicRequired: true, calls };
  return paymasterUrl ? { ...base, capabilities: { paymasterService: { url: paymasterUrl } } } : base;
}

/**
 * Whether a wallet_getCapabilities answer offers an ERC-7677 paymaster service on this chain
 * (`{ "0x164ce": { paymasterService: { supported: true } } }`, keyed like supportsAtomicBatch).
 */
export function supportsPaymasterService(caps: unknown, chainId: number): boolean {
  if (!caps || typeof caps !== "object") return false;
  const table = caps as Record<string, unknown>;
  const key = Object.keys(table).find((k) => k.toLowerCase() === hex(chainId)) ?? (String(chainId) in table ? String(chainId) : "0x0");
  const entry = table[key] as { paymasterService?: { supported?: unknown } } | undefined;
  return !!entry && typeof entry === "object" && entry.paymasterService?.supported === true;
}

/**
 * The paymaster URL to pass in wallet_sendCalls, or undefined: needs NEXT_PUBLIC_PAYMASTER_SERVICE_URL
 * (off when unset) and a wallet that advertises paymasterService for the chain.
 */
export function paymasterServiceFor(caps: unknown, chainId: number, url: string | undefined): string | undefined {
  const u = url?.trim();
  if (!u || !/^https?:\/\//.test(u)) return undefined;
  return supportsPaymasterService(caps, chainId) ? u : undefined;
}

/** wallet_sendCalls answers `{ id }` (v2) or the bare id string (drafts). */
export function callsId(res: unknown): string | undefined {
  if (typeof res === "string") return res;
  const id = (res as { id?: unknown } | null)?.id;
  return typeof id === "string" ? id : undefined;
}

export type CallsOutcome =
  | { state: "pending" }
  | { state: "success"; txHash: string }
  | { state: "failed"; txHash?: string; reason: string };

/**
 * Reads a wallet_getCallsStatus answer. v2 uses numeric codes (1xx pending, 200 confirmed,
 * 4xx not submitted, 5xx/6xx reverted); drafts used "PENDING" / "CONFIRMED". The hash is the
 * last receipt's: an atomic batch has exactly one transaction.
 */
export function readCallsStatus(res: unknown): CallsOutcome {
  const r = (res ?? {}) as { status?: unknown; receipts?: Array<{ transactionHash?: string; status?: string }> };
  const receipts = Array.isArray(r.receipts) ? r.receipts : [];
  const txHash = receipts.length ? receipts[receipts.length - 1].transactionHash : undefined;
  const s = r.status;
  const confirmed = s === 200 || s === "CONFIRMED" || s === "confirmed";
  if (confirmed) {
    if (receipts.some((x) => x.status === "0x0" || x.status === "reverted")) return { state: "failed", txHash, reason: "The batch reverted on-chain. Nothing was charged except gas." };
    return txHash ? { state: "success", txHash } : { state: "failed", reason: "The wallet reported no transaction for the batch." };
  }
  if (typeof s === "number" && s >= 400) {
    return { state: "failed", txHash, reason: s >= 500 ? "The batch reverted on-chain. Nothing was charged except gas." : "The wallet did not submit the batch." };
  }
  return { state: "pending" };
}

/** EIP-1193 4001, or a "user rejected" message. */
function rejected(err: unknown): boolean {
  const code = (err as { code?: number })?.code;
  const msg = String((err as { message?: string })?.message ?? err ?? "");
  return code === 4001 || /user rejected|user denied|rejected the request/i.test(msg);
}

/**
 * Whether a wallet_sendCalls error happened before anything was submitted and is about the
 * method itself, so the card can fall back to one transaction at a time: method missing or
 * unsupported (4200, 4100, -32601, EIP-5792 57xx), parameters from another draft (-32602), or a
 * message that says so. A user rejection is never a fallback: it resets silently.
 */
export function isBatchUnavailable(err: unknown): boolean {
  if (rejected(err)) return false;
  const code = (err as { code?: number })?.code;
  if (code === 4200 || code === 4100 || code === -32601 || code === -32602 || (typeof code === "number" && code >= 5700 && code <= 5799)) return true;
  const msg = String((err as { message?: string })?.message ?? err ?? "");
  return /not supported|unsupported|does not exist|not available|unknown method|method not found|not implemented/i.test(msg);
}

/** Body of POST /api/points/claim: one stage, or the stages of one batch (docs/registry.md). */
export function claimBody(shortId: string | undefined, txHash: string, stages: number[] | undefined) {
  if (!stages || stages.length === 0) return { shortId, txHash };
  return stages.length === 1 ? { shortId, txHash, stage: stages[0] } : { shortId, txHash, stage: stages[0], stages };
}
