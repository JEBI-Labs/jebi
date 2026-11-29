/**
 * Card runner side of sponsored calls: what the wallet signs (eth_signTypedData_v4) and what is
 * sent to POST /api/sponsor. Pure, so it is unit-tested.
 */
import { randomSponsorNonce, sponsoredCallTypedData } from "@jebi/core";

export interface EligibilityAnswer {
  eligible: boolean;
  reason?: string;
  remaining: number;
  /** `salt`: this deployment's EIP-712 domain salt (web audit S-4), echoed into the signed domain. */
  call?: { target: `0x${string}`; dataHash: `0x${string}`; salt: `0x${string}` };
}

/** How long a signed request stays valid (the server accepts at most an hour). */
export const SPONSOR_TTL_SECONDS = 600;

/** The eligibility URL for one step, with the step's user params (they change the calldata). */
export function eligibilityUrl(shortId: string, stage: number, account: string, params: Record<string, string> = {}): string {
  const q = new URLSearchParams({ ...params, account, shortId, stage: String(stage) });
  return `/api/sponsor/eligibility?${q.toString()}`;
}

/** The typed data to sign and the request body, from an eligible answer. */
export function sponsoredRequest(args: {
  shortId: string; stage: number; account: `0x${string}`; eligibility: EligibilityAnswer;
  params?: Record<string, string>; nowSeconds: number; nonce?: bigint;
}) {
  const call = args.eligibility.call;
  if (!args.eligibility.eligible || !call || !/^0x[0-9a-fA-F]{64}$/.test(call.salt ?? "")) throw new Error("not eligible for sponsorship");
  const nonce = args.nonce ?? randomSponsorNonce();
  const deadline = BigInt(args.nowSeconds + SPONSOR_TTL_SECONDS);
  const typedData = sponsoredCallTypedData({
    card: args.shortId, stage: BigInt(args.stage), account: args.account, target: call.target, dataHash: call.dataHash, nonce, deadline,
  }, call.salt);
  const body = (signature: `0x${string}`) => ({
    shortId: args.shortId, stage: args.stage, account: args.account, nonce: nonce.toString(), deadline: deadline.toString(),
    signature, params: args.params ?? {},
  });
  return { typedData, body };
}
