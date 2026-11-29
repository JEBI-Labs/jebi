import { getTypesForEIP712Domain, serializeTypedData } from 'viem';
import { randomSponsorNonce, sponsoredCallTypedData } from '@jebi/core';

/**
 * Sponsored calls ("Gas free · sponsored"): the JEBI relayer sends a sponsorable step and pays the
 * gas; the wallet only signs an EIP-712 SponsoredCall. The typed data comes from @jebi/core
 * (`sponsoredCallTypedData`, the same builder the site and the server use), and this module mirrors
 * the site's request shape (apps/web/src/app/_lib/sponsor-client.ts) — test/sponsor.test.ts pins
 * both against each other. Pure, so it is unit-tested.
 */

export interface EligibilityAnswer {
  eligible: boolean;
  reason?: string;
  remaining: number;
  /** `salt`: the deployment's EIP-712 domain salt (web audit S-4), signed into the domain. */
  call?: { target: `0x${string}`; dataHash: `0x${string}`; salt: `0x${string}` };
}

/** How long a signed request stays valid (the server accepts at most an hour). Same as the site. */
export const SPONSOR_TTL_SECONDS = 600;

/** The capsule text while a step runs sponsored (the shared card hides the commission line then). */
export const SPONSORED_LABEL = 'Gas free · sponsored';

/** GET path for one step's eligibility, with the step's user params (they change the calldata). */
export function eligibilityPath(shortId: string, stage: number, account: string, params: Record<string, string> = {}): string {
  const q = new URLSearchParams({ ...params, account, shortId, stage: String(stage) });
  return `/api/sponsor/eligibility?${q.toString()}`;
}

/** Reads the eligibility answer defensively: anything unexpected is "not eligible". */
export function readEligibility(body: unknown): EligibilityAnswer | null {
  const b = body as Partial<EligibilityAnswer> | null;
  if (!b || typeof b.eligible !== 'boolean') return null;
  const call = b.call && /^0x[0-9a-fA-F]{40}$/.test(b.call.target ?? '') && /^0x[0-9a-fA-F]{64}$/.test(b.call.dataHash ?? '') && /^0x[0-9a-fA-F]{64}$/.test(b.call.salt ?? '') ? b.call : undefined;
  return { eligible: b.eligible && !!call, reason: typeof b.reason === 'string' ? b.reason : undefined, remaining: Number(b.remaining) || 0, call };
}

/**
 * Whether this step runs sponsored: the API marked it sponsorable, the wallet is eligible (with the
 * call to sign), sponsorship has not been turned off for this card in this session (refusal,
 * pause, failure), and the step is not part of a one-confirmation batch (that path pays itself).
 */
export function shouldSponsor(args: {
  sponsorable: boolean; eligibility: EligibilityAnswer | null; off: boolean; batching: boolean;
}): boolean {
  return args.sponsorable && !args.off && !args.batching && !!args.eligibility?.eligible && !!args.eligibility.call;
}

/** The typed data to sign (as the eth_signTypedData_v4 JSON) and the POST /api/sponsor body. */
export function sponsoredRequest(args: {
  shortId: string; stage: number; account: `0x${string}`; eligibility: EligibilityAnswer;
  params?: Record<string, string>; nowSeconds: number; nonce?: bigint;
}) {
  const call = args.eligibility.call;
  if (!args.eligibility.eligible || !call || !/^0x[0-9a-fA-F]{64}$/.test(call.salt ?? '')) throw new Error('not eligible for sponsorship');
  const nonce = args.nonce ?? randomSponsorNonce();
  const deadline = BigInt(args.nowSeconds + SPONSOR_TTL_SECONDS);
  const typedData = sponsoredCallTypedData({
    card: args.shortId, stage: BigInt(args.stage), account: args.account, target: call.target, dataHash: call.dataHash, nonce, deadline,
  }, call.salt);
  const body = (signature: `0x${string}`) => ({
    shortId: args.shortId, stage: args.stage, account: args.account, nonce: nonce.toString(), deadline: deadline.toString(),
    signature, params: args.params ?? {},
  });
  // Same JSON wagmi/viem send for eth_signTypedData_v4: EIP712Domain added, bigints as decimal strings.
  const json = serializeTypedData({
    ...typedData,
    types: { EIP712Domain: getTypesForEIP712Domain({ domain: typedData.domain }), ...typedData.types },
  } as unknown as Parameters<typeof serializeTypedData>[0]);
  return { typedData, json, body };
}

export type SponsorSubmit =
  | { kind: 'ok'; txHash: `0x${string}` }
  | { kind: 'paused'; message: string }
  | { kind: 'error'; message: string };

/** Classifies the POST /api/sponsor answer: a relayed hash, "paused" (run it paid), or an error. */
export function readSponsorSubmit(status: number, body: unknown): SponsorSubmit {
  const b = (body ?? {}) as { txHash?: unknown; error?: unknown };
  if (status >= 200 && status < 300 && typeof b.txHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(b.txHash)) {
    return { kind: 'ok', txHash: b.txHash as `0x${string}` };
  }
  const message = typeof b.error === 'string' ? b.error : `Sponsorship failed (${status}).`;
  if (status === 503 || /sponsorship is paused/i.test(message)) return { kind: 'paused', message };
  if (status === 404 && /not enabled/i.test(message)) return { kind: 'paused', message: 'Sponsorship is not enabled.' };
  return { kind: 'error', message };
}

/**
 * After the wallet was asked to sign: a user rejection (4001) cancels silently; any other failure
 * means the wallet cannot (or will not) sign typed data, so the step runs paid.
 */
export function signFailure(err: unknown): 'cancelled' | 'fallback' {
  const code = (err as { code?: number })?.code;
  const msg = err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err);
  if (code === 4001 || /user rejected|user denied|rejected the request/i.test(msg)) return 'cancelled';
  return 'fallback';
}
