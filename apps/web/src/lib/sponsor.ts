/**
 * Sponsored calls through the JEBI relayer (JEBI_RELAYER_KEY). Pure policy and verification logic:
 * the chain, database and clock are injected, so every rule is unit-tested. Route handlers:
 * GET /api/sponsor/eligibility and POST /api/sponsor.
 *
 * A stage is sponsorable when its registry block says `sponsorable` (no ETH or tokens from the
 * user; the beneficiary is an explicit argument), it runs on GIWA Sepolia, and the transaction the
 * server derives for the signer has value 0 and no approvals. The relayer always sends the direct
 * call (never through a commission router: there is nothing to charge on a zero-value call).
 *
 * Hardening (web audit S-1, S-2, S-4, nonce wedge):
 *  - the beneficiary must be an EOA, or an EOA delegated to Simple7702Account (EIP-7702); other code
 *    is refused, so no contract can run (or ERC-1271 "sign") inside a sponsored call;
 *  - the per-wallet and global caps and the cool-down are taken atomically BEFORE any send
 *    (`reserve`: count → decide → insert under one database lock), and failed attempts count;
 *  - the relayed transaction carries a FIXED gas limit (policy.gasLimit) and the simulation must
 *    fit in it; it goes out through the single-writer nonce manager (lib/relayer-tx.ts);
 *  - the EIP-712 domain is bound to this deployment (`salt`, see @jebi/core sponsor.ts);
 *  - an unhealthy relayer queue (stuck or too many pending transactions) pauses sponsorship.
 */
import { isAddress, type Hex } from 'viem';
import {
  blockRegistry, blockTarget, calldataHash, CHAIN_ID, isSimple7702Delegation, sponsoredCallTypedData,
  type BlockRegistry, type DojangStatus, type TxPayload,
} from '@jebi/core';
import { CallError, toPostResponse, type BlinkRow } from './call-logic';
import { DEFAULT_SPONSOR_POLICY, loadConfig, type SponsorPolicy } from './config';
import type { Refusal } from './reservation';
import { logEvent } from './log';

export { DEFAULT_SPONSOR_POLICY, type SponsorPolicy };

/** Reads the sponsorship env; `undefined` (feature off) unless JEBI_RELAYER_KEY is set and valid. */
export function parseSponsorPolicy(env: Record<string, string | undefined>): SponsorPolicy | undefined {
  return loadConfig(env).sponsor;
}

export class SponsorError extends Error {
  constructor(msg: string, public status = 400) { super(msg); }
}

/** Everything the policy needs from the outside world. */
export interface SponsorDeps {
  policy: SponsorPolicy;
  now: () => bigint; // unix seconds
  relayerBalance: () => Promise<bigint>;
  /** Advisory count of sponsored calls (every status) for `account` / overall since `since`. */
  countSince: (since: bigint, account?: string) => Promise<number>;
  dojang: (account: `0x${string}`) => Promise<DojangStatus>;
  /** eth_getCode of the beneficiary (undefined / '0x' for an EOA). Throws on RPC failure. */
  getCode: (account: `0x${string}`) => Promise<Hex | undefined>;
  /** Relayer queue health (lib/relayer-tx.ts); false pauses sponsorship. */
  queueHealthy: () => Promise<boolean>;
  /** This deployment's EIP-712 salt (sponsorSalt(baseUrl)). */
  salt: Hex;
  registry?: BlockRegistry;
  /** Base URL and builtins for deriving the call (the same values the card POST uses). */
  postOpts: { baseUrl: string; stampSchemaUid: `0x${string}`; demoAttestations: Record<string, `0x${string}`> };
}

/** The direct call the relayer would send for this signer, re-derived from the card (never from the client). */
export function deriveSponsoredCall(
  blink: BlinkRow, stage: number, account: `0x${string}`, params: Record<string, string>, deps: Pick<SponsorDeps, 'registry' | 'postOpts' | 'now'>,
): { tx: TxPayload; target: `0x${string}`; dataHash: `0x${string}` } {
  if (blink.template !== 'chain') throw new SponsorError('only registry cards can be sponsored');
  const registry = deps.registry ?? blockRegistry;
  let stages: { blockId: string; params?: Record<string, unknown> }[];
  try {
    stages = JSON.parse(blink.params).stages;
  } catch {
    throw new SponsorError('invalid card definition', 500);
  }
  if (!Array.isArray(stages) || !Number.isInteger(stage) || stage < 0 || stage >= stages.length) throw new SponsorError('invalid stage');
  const block = registry.get(stages[stage].blockId);
  if (!block?.sponsorable || block.chainId !== CHAIN_ID) throw new SponsorError('this step is not sponsorable');
  let res;
  try {
    // No routers: the relayer sends the plain call (zero value, so no commission is lost).
    res = toPostResponse(blink, { ...params, stage: String(stage) }, account, { ...deps.postOpts, now: deps.now() });
  } catch (e) {
    throw new SponsorError((e as Error).message, e instanceof CallError ? e.status : 400);
  }
  const tx = res.transaction;
  const target = blockTarget(block, stages[stage].params ?? {});
  if (tx.value !== '0' || res.approvals?.length || tx.to.toLowerCase() !== target.toLowerCase() || (tx.chainId ?? CHAIN_ID) !== CHAIN_ID) {
    throw new SponsorError('this step is not sponsorable');
  }
  return { tx, target, dataHash: calldataHash(tx.data) };
}

export interface Eligibility {
  eligible: boolean;
  reason?: string;
  /** Sponsored calls left today for this wallet. */
  remaining: number;
  /** When eligible: what the wallet signs (besides nonce and deadline), and the domain salt. */
  call?: { target: `0x${string}`; dataHash: `0x${string}`; salt: `0x${string}` };
}

const DAY = 86_400n;
export const PAUSED = 'Sponsorship is paused: the JEBI relayer is low on gas or busy. You can still run this step and pay the gas yourself.';
const CONTRACT_REFUSED = 'Sponsored gas is for wallets without contract code (or EIP-7702 wallets delegated to Simple7702Account).';

/** EOA, or an EOA delegated to Simple7702Account. Fails closed when the code cannot be read. */
export async function beneficiaryProblem(account: `0x${string}`, deps: Pick<SponsorDeps, 'getCode'>): Promise<string | null> {
  let code: Hex | undefined;
  try {
    code = await deps.getCode(account);
  } catch {
    return 'Could not check this wallet right now. Try again, or pay the gas yourself.';
  }
  if (!code || code === '0x' || isSimple7702Delegation(code)) return null;
  return CONTRACT_REFUSED;
}

export async function checkEligibility(
  blink: BlinkRow, stage: number, account: string, params: Record<string, string>, deps: SponsorDeps,
): Promise<Eligibility> {
  if (!isAddress(account)) throw new SponsorError('invalid account');
  const acct = account.toLowerCase() as `0x${string}`;
  let call;
  try {
    call = deriveSponsoredCall(blink, stage, acct, params, deps);
  } catch (e) {
    if (e instanceof SponsorError && e.status === 400) return { eligible: false, reason: e.message, remaining: 0 };
    throw e;
  }
  const since = deps.now() - DAY;
  const [mine, all, balance, healthy] = await Promise.all([
    deps.countSince(since, acct), deps.countSince(since), deps.relayerBalance(), deps.queueHealthy().catch(() => false),
  ]);
  const remaining = Math.max(0, deps.policy.perWalletDaily - mine);
  const no = (reason: string) => ({ eligible: false, reason, remaining });
  if (balance < deps.policy.minRelayerBalance || !healthy) return no(PAUSED);
  if (all >= deps.policy.globalDaily) return no('Today\'s sponsored calls are used up. Try again tomorrow, or pay the gas yourself.');
  if (remaining === 0) return no(`This wallet has used its ${deps.policy.perWalletDaily} sponsored calls for today.`);
  const codeProblem = await beneficiaryProblem(acct, deps);
  if (codeProblem) return no(codeProblem);
  if (deps.policy.requireDojang && !(await deps.dojang(acct)).verified) return no('Sponsored gas is for DOJANG-verified wallets.');
  return { eligible: true, remaining, call: { target: call.target, dataHash: call.dataHash, salt: deps.salt } };
}

export interface SponsorRequest {
  shortId: string;
  stage: number;
  account: `0x${string}`;
  nonce: string;
  deadline: string;
  signature: `0x${string}`;
  params?: Record<string, string>;
}

const PARAM_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

/** Validates the body shape of POST /api/sponsor. Unknown fields are refused. */
export function parseSponsorRequest(body: unknown): SponsorRequest {
  const b = body as Partial<Record<keyof SponsorRequest, unknown>> | null;
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new SponsorError('invalid body');
  const known = new Set(['shortId', 'stage', 'account', 'nonce', 'deadline', 'signature', 'params']);
  if (Object.keys(b).some((k) => !known.has(k))) throw new SponsorError('unknown field in body');
  if (typeof b.shortId !== 'string' || !/^[0-9a-z]{4,16}$/.test(b.shortId)) throw new SponsorError('invalid shortId');
  const stage = typeof b.stage === 'string' && /^\d{1,2}$/.test(b.stage) ? Number(b.stage) : b.stage;
  if (!Number.isInteger(stage) || (stage as number) < 0 || (stage as number) > 16) throw new SponsorError('invalid stage');
  if (typeof b.account !== 'string' || !isAddress(b.account)) throw new SponsorError('invalid account');
  if (typeof b.nonce !== 'string' || !/^\d{1,78}$/.test(b.nonce)) throw new SponsorError('invalid nonce');
  if (typeof b.deadline !== 'string' || !/^\d{1,20}$/.test(b.deadline)) throw new SponsorError('invalid deadline');
  if (typeof b.signature !== 'string' || !/^0x[0-9a-fA-F]{2,2048}$/.test(b.signature)) throw new SponsorError('invalid signature');
  const params = b.params ?? {};
  if (typeof params !== 'object' || Array.isArray(params) || Object.entries(params as object).some(([k, v]) => !PARAM_KEY.test(k) || typeof v !== 'string' || v.length > 256)) {
    throw new SponsorError('invalid params');
  }
  return {
    shortId: b.shortId, stage: stage as number, account: b.account.toLowerCase() as `0x${string}`,
    nonce: b.nonce, deadline: b.deadline, signature: b.signature as `0x${string}`, params: params as Record<string, string>,
  };
}

export type ReserveOutcome = { ok: true; id: string } | { ok: false; reason: Refusal | 'replay'; retryAfter?: number };

export interface SubmitDeps extends SponsorDeps {
  /** EOA ecrecover only for EOAs; EIP-7702 accounts verify as the EOA key (viem verifyTypedData). */
  verifyTypedData: (args: ReturnType<typeof sponsoredCallTypedData> & { address: `0x${string}`; signature: `0x${string}` }) => Promise<boolean>;
  /**
   * Atomically checks the per-wallet / global caps and the cool-down and inserts the (account,
   * nonce) row (status pending). Every earlier row counts, failed ones included. 'replay' when the
   * nonce was used.
   */
  reserve: (row: { account: string; nonce: string; shortId: string; stage: number; target: string }) => Promise<ReserveOutcome>;
  /** eth_estimateGas of the transaction from the relayer; throws with the revert reason. */
  estimateGas: (tx: TxPayload) => Promise<bigint>;
  /** Sends from the relayer with this exact gas limit (lib/relayer-tx.ts); returns the tx hash. */
  send: (tx: TxPayload, gas: bigint, refId: string) => Promise<`0x${string}`>;
  markSubmitted: (id: string, txHash: `0x${string}`) => Promise<void>;
  markFailed: (id: string) => Promise<void>;
}

const REFUSALS: Record<Refusal | 'replay', [string, number]> = {
  global: ['Today\'s sponsored calls are used up. Try again tomorrow, or pay the gas yourself.', 403],
  account: ['This wallet has used its sponsored calls for today.', 403],
  cooldown: ['Wait a little before the next sponsored call from this wallet.', 429],
  replay: ['this signed request was already used', 409],
};

/** POST /api/sponsor: verify, re-derive, police, reserve, simulate, send. Returns the relayed tx hash. */
export async function submitSponsored(blink: BlinkRow, req: SponsorRequest, deps: SubmitDeps): Promise<{ txHash: `0x${string}`; remaining: number }> {
  const now = deps.now();
  const deadline = BigInt(req.deadline);
  const log = (decision: string, reason: string, extra: Record<string, string | number> = {}) =>
    logEvent('sponsor_decision', { decision, reason, account: req.account, shortId: blink.shortId, stage: req.stage, ...extra }, decision === 'sent' ? 'info' : 'warn');
  if (deadline <= now) throw new SponsorError('the signed request has expired; sign again');
  if (deadline > now + BigInt(deps.policy.maxDeadlineSeconds)) throw new SponsorError('deadline too far in the future');

  const call = deriveSponsoredCall(blink, req.stage, req.account, req.params ?? {}, deps);
  const typed = sponsoredCallTypedData({
    card: blink.shortId, stage: BigInt(req.stage), account: req.account, target: call.target,
    dataHash: call.dataHash, nonce: BigInt(req.nonce), deadline,
  }, deps.salt);
  let valid = false;
  try {
    valid = await deps.verifyTypedData({ ...typed, address: req.account, signature: req.signature });
  } catch {
    valid = false;
  }
  if (!valid) { log('refused', 'bad signature'); throw new SponsorError('the signature does not match this account and call', 401); }

  const elig = await checkEligibility(blink, req.stage, req.account, req.params ?? {}, deps);
  if (!elig.eligible) {
    log('refused', elig.reason ?? 'not eligible');
    throw new SponsorError(elig.reason ?? 'not eligible', elig.reason === PAUSED ? 503 : 403);
  }

  const r = await deps.reserve({ account: req.account, nonce: req.nonce, shortId: blink.shortId, stage: req.stage, target: call.target.toLowerCase() });
  if (!r.ok) {
    log('refused', r.reason);
    const [msg, status] = REFUSALS[r.reason];
    throw new SponsorError(msg, status);
  }
  const id = r.id;
  let gas: bigint;
  try {
    gas = await deps.estimateGas(call.tx);
  } catch (e) {
    await deps.markFailed(id);
    log('failed', 'simulation reverted');
    throw new SponsorError(`the call would revert: ${(e as Error).message.split('\n')[0].slice(0, 200)}`);
  }
  if (gas > deps.policy.gasLimit) {
    await deps.markFailed(id);
    log('refused', 'gas above the sponsored limit', { gas: gas.toString() });
    throw new SponsorError('this call needs more gas than JEBI sponsors; pay the gas yourself', 403);
  }
  let txHash: `0x${string}`;
  try {
    txHash = await deps.send(call.tx, deps.policy.gasLimit, id);
  } catch (e) {
    await deps.markFailed(id);
    const paused = (e as Error)?.name === 'RelayerPaused' || (e as Error)?.constructor?.name === 'RelayerPaused';
    log('failed', paused ? 'relayer paused' : 'send failed');
    if (paused) throw new SponsorError(PAUSED, 503);
    throw new SponsorError('the relayer could not send the transaction; try again or pay the gas yourself', 502);
  }
  await deps.markSubmitted(id, txHash);
  log('sent', 'ok', { txHash });
  return { txHash, remaining: Math.max(0, elig.remaining - 1) };
}
