/**
 * Typed client of JEBI's own v0.9 sponsorship routes: POST /api/paymaster/v09 (ERC-7677) and POST
 * /api/bundler/v09. The browser never talks to a bundler. No policy here: the server decides.
 */
import { CHAIN_ID_HEX, ENTRY_POINT_V09, type RpcUserOperation } from "@jebi/core";
import type { Hex } from "viem";

export interface SponsorFields { paymaster: Hex; paymasterData: Hex; paymasterVerificationGasLimit: Hex; paymasterPostOpGasLimit: Hex }
export interface GasFields { preVerificationGas: Hex; verificationGasLimit: Hex; callGasLimit: Hex }
export interface FeeFields { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex }
export interface CardStep { card: string; stage: number }

/** `signed`, `unknown` and any state added later mean "no answer yet", never "failed". */
export type RunStatus =
  | { state: "sealed"; success: boolean; transactionHash: Hex }
  | { state: "expired" | "refused" | "unknown" | "waiting" };

export interface SponsorService {
  /** Whether signing and submission are both switched on. */
  available(): Promise<boolean>;
  fees(): Promise<FeeFields>;
  /** The full policy without using up a daily slot. */
  stub(op: RpcUserOperation, step: CardStep): Promise<SponsorFields>;
  estimate(op: RpcUserOperation): Promise<GasFields>;
  /** The real paymaster signature. Uses one daily slot. */
  sponsor(op: RpcUserOperation, step: CardStep): Promise<SponsorFields>;
  send(op: RpcUserOperation): Promise<void>;
  status(hash: Hex): Promise<RunStatus>;
}

/** The server answered, with a reason. */
export class ServiceError extends Error {
  constructor(public code: number, message: string) { super(message); }
}
/** No usable answer: the request may or may not have arrived. */
export class NoAnswer extends Error {}

const NOT_SPONSORED = -32000;
const RATE_LIMITED = -32005;

/** The paymaster's refusals (lib/erc7677.ts, lib/userop.ts) in the words of the page. `limit`: a daily one. */
const REFUSALS: { match: RegExp; say: string; limit?: true }[] = [
  { match: /this account has used/i, say: "This account has used its free runs for today.", limit: true },
  { match: /new accounts are used up/i, say: "JEBI has made as many new accounts as it can today.", limit: true },
  { match: /from this network/i, say: "There were too many free runs from your network today.", limit: true },
  { match: /used up/i, say: "Today’s free runs on JEBI are used up.", limit: true },
  { match: /earlier operation/i, say: "An earlier run of this account has no result yet. Wait a few minutes, then try again." },
  { match: /DOJANG/i, say: "JEBI pays the gas only for accounts verified with Dojang right now, and a new passkey account is not. You can run this card with a wallet." },
  { match: /deposit|switched off|priority fee/i, say: "Free runs are paused right now. Try again later, or run this card with a wallet." },
];
const refusal = (e: unknown) => (e instanceof ServiceError && e.code === NOT_SPONSORED ? REFUSALS.find((r) => r.match.test(e.message)) : undefined);

/** A daily limit, as opposed to a refusal that waiting does not change. */
export const isLimit = (e: unknown): boolean => !!refusal(e)?.limit;

/** The server's reason as a sentence a person can read. */
export function serviceMessage(e: unknown): string {
  if (!(e instanceof ServiceError)) return "Could not reach the JEBI server. Check your connection and try again.";
  if (e.code === RATE_LIMITED) return "Too many requests. Wait a minute, then try again.";
  return refusal(e)?.say ?? "JEBI could not prepare this run. Try again in a moment.";
}

const isHex = (v: unknown): v is Hex => typeof v === "string" && /^0x[0-9a-fA-F]*$/.test(v);

/** Exactly these hex fields, or an error: nothing else from the server gets near the operation. */
function pick<K extends string>(v: unknown, keys: readonly K[]): Record<K, Hex> {
  const out = {} as Record<K, Hex>;
  for (const k of keys) {
    const x = (v as Record<string, unknown> | null)?.[k];
    if (!isHex(x) || x === "0x") throw new NoAnswer(`bad ${k}`);
    out[k] = x;
  }
  return out;
}

const SPONSOR_KEYS = ["paymaster", "paymasterData", "paymasterVerificationGasLimit", "paymasterPostOpGasLimit"] as const;

export function sponsorService(fetchFn: typeof fetch = (...a) => fetch(...a), timeoutMs = 20_000): SponsorService {
  async function rpc(path: string, method: string, params: unknown[]): Promise<unknown> {
    let body: { result?: unknown; error?: { code?: unknown; message?: unknown } | string } | null;
    try {
      const res = await fetchFn(path, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 404) throw new ServiceError(NOT_SPONSORED, "not sponsored: passkey runs are switched off right now");
      body = await res.json();
    } catch (e) {
      if (e instanceof ServiceError) throw e;
      throw new NoAnswer(method);
    }
    if (body?.error && typeof body.error === "object") throw new ServiceError(Number(body.error.code) || -32603, String(body.error.message ?? ""));
    if (!body || body.result === undefined) throw new NoAnswer(method);
    return body.result;
  }
  const paymaster = (method: string, op: RpcUserOperation, step: CardStep) => rpc("/api/paymaster/v09", method, [op, ENTRY_POINT_V09, CHAIN_ID_HEX, step]);
  const bundler = (method: string, ...params: unknown[]) => rpc("/api/bundler/v09", method, params);

  return {
    async available() {
      try {
        const res = await fetchFn("/api/health", { signal: AbortSignal.timeout(timeoutMs) });
        const f = ((await res.json()) as { features?: Record<string, unknown> }).features;
        return f?.paymasterV09 === true && f?.bundlerV09 === true;
      } catch {
        throw new NoAnswer("health");
      }
    },
    fees: async () => pick(await bundler("jebi_getUserOperationGasPrice"), ["maxFeePerGas", "maxPriorityFeePerGas"]),
    stub: async (op, step) => pick(await paymaster("pm_getPaymasterStubData", op, step), SPONSOR_KEYS),
    estimate: async (op) => pick(await bundler("eth_estimateUserOperationGas", op, ENTRY_POINT_V09), ["preVerificationGas", "verificationGasLimit", "callGasLimit"]),
    sponsor: async (op, step) => pick(await paymaster("pm_getPaymasterData", op, step), SPONSOR_KEYS),
    async send(op) { await bundler("eth_sendUserOperation", op, ENTRY_POINT_V09); },
    async status(hash) {
      const s = (await bundler("jebi_getUserOperationStatus", hash)) as { state?: unknown; success?: unknown; transactionHash?: unknown };
      if (s?.state === "sealed" && typeof s.success === "boolean" && isHex(s.transactionHash) && s.transactionHash.length === 66) {
        return { state: "sealed", success: s.success, transactionHash: s.transactionHash };
      }
      return { state: s?.state === "expired" || s?.state === "refused" || s?.state === "unknown" ? s.state : "waiting" };
    },
  };
}
