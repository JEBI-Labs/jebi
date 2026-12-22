/**
 * ERC-7677 paymaster web service methods, pure over injected policy, signer and reservations:
 *   pm_getPaymasterStubData(userOp, entryPoint, chainId, context) → stub fields for estimation
 *   pm_getPaymasterData(userOp, entryPoint, chainId, context)     → the signed paymasterData
 *
 * `context` must be { card: "<shortId>", stage: <n> } (the card step being run). Both methods run
 * the full policy (lib/userop.ts); the stub skips only the gas/fee bounds, which are not known yet.
 * pm_getPaymasterData then RESERVES the sender's daily slot atomically (count → decide → insert in
 * one locked transaction, web audit P-3) before anything is signed, and signs for a short window.
 */
import { numberToHex, type Hex } from 'viem';
import {
  CHAIN_ID, STUB_PAYMASTER_SIGNATURE, encodePaymasterData, signPaymasterFields,
  type RpcUserOperation,
} from '@jebi/core';
import { checkUserOp, parseContext, V08_PROFILE, type UserOpPolicyDeps, type UserOpProfile } from './userop';
import type { Refusal } from './reservation';
import { logEvent } from './log';

/** Why a slot was refused; the last four exist only on the v0.9 path (reserve-v09.ts). */
export type PaymasterRefusal = Refusal | 'budget' | 'newAccounts' | 'pending' | 'ip';
export type PaymasterReserve = { ok: true } | { ok: false; reason: PaymasterRefusal };

export interface PaymasterReservation {
  sender: string; nonce: string; shortId: string; stage: number; target: string;
  /** Last second the signature is good for, its worst-case charge, and whether it creates the account. */
  validUntil: number; maxCostWei: bigint; createsAccount: boolean;
}

export interface PaymasterService {
  address: Hex;
  sign: (hash: Hex) => Promise<Hex>;
  deps: UserOpPolicyDeps;
  /** Default: EntryPoint v0.8 (V08_PROFILE). */
  profile?: UserOpProfile;
  /**
   * Atomically reserves one sponsored operation for `sender` (idempotent per sender + nonce: a
   * retry for the same nonce reuses its slot — only one operation per nonce can ever execute).
   */
  reserve: (row: PaymasterReservation) => Promise<PaymasterReserve>;
  /** EntryPoint deposit of the paymaster (wei); below limits.minDeposit nothing is signed. */
  deposit: () => Promise<bigint>;
}

export class RpcError extends Error {
  constructor(public code: number, msg: string) { super(msg); }
}

const SPONSOR = { name: 'JEBI', icon: 'https://jebi-app.onrender.com/icon.svg' };
const REFUSED: Record<PaymasterRefusal, string> = {
  global: 'today\'s sponsored operations are used up',
  account: 'this account has used its sponsored operations for today',
  cooldown: 'wait a little before the next sponsored operation',
  budget: 'today\'s gas budget for sponsored operations is used up',
  newAccounts: 'today\'s sponsored new accounts are used up',
  pending: 'an earlier operation of this account can still run; wait for its result',
  ip: 'too many sponsored operations from this network today',
};

/** The paymaster gas fields JEBI signs over: the op's own within caps, else the defaults; postOp 0. */
function withPaymasterGas(op: RpcUserOperation, profile: UserOpProfile): RpcUserOperation {
  return {
    ...op,
    paymasterVerificationGasLimit: op.paymasterVerificationGasLimit ?? numberToHex(profile.paymasterVerificationGas),
    paymasterPostOpGasLimit: op.paymasterPostOpGasLimit ?? '0x0',
  };
}

export async function handlePaymasterRpc(method: string, params: unknown, svc: PaymasterService): Promise<unknown> {
  if (method !== 'pm_getPaymasterStubData' && method !== 'pm_getPaymasterData') throw new RpcError(-32601, `method ${method} not supported`);
  if (!Array.isArray(params) || params.length < 4) throw new RpcError(-32602, 'params: [userOp, entryPoint, chainId, context] with context { card, stage }');
  const [rawOp, entryPoint, chainId, context] = params as [RpcUserOperation, string, string, unknown];
  if (!rawOp || typeof rawOp !== 'object') throw new RpcError(-32602, 'invalid userOp');
  const profile = svc.profile ?? V08_PROFILE;
  const op = withPaymasterGas(rawOp, profile);
  const stub = method === 'pm_getPaymasterStubData';
  const log = (decision: string, reason: string) =>
    logEvent('paymaster_decision', { entryPoint: profile.version, method, decision, reason, sender: typeof op.sender === 'string' ? op.sender.toLowerCase() : null, nonce: typeof op.nonce === 'string' ? op.nonce : null }, decision === 'signed' ? 'info' : 'warn');

  const verdict = await checkUserOp(op, entryPoint, chainId, context, svc.deps, { stub, profile });
  if (!verdict.ok) { log('refused', verdict.reason); throw new RpcError(-32000, `not sponsored: ${verdict.reason}`); }
  const now = Number(svc.deps.now());
  if (stub) {
    log('stub', 'ok');
    return {
      paymaster: svc.address,
      paymasterData: encodePaymasterData(now + svc.deps.limits.ttlSeconds, 0, STUB_PAYMASTER_SIGNATURE),
      paymasterVerificationGasLimit: numberToHex(profile.paymasterVerificationGas),
      paymasterPostOpGasLimit: numberToHex(profile.caps.paymasterPostOpGasLimit),
      sponsor: SPONSOR,
      isFinal: false,
    };
  }
  let deposit: bigint;
  try {
    deposit = await svc.deposit();
  } catch {
    log('refused', 'deposit unreadable');
    throw new RpcError(-32000, 'not sponsored: the paymaster deposit cannot be read right now');
  }
  if (deposit < svc.deps.limits.minDeposit || deposit < verdict.cost) {
    log('refused', 'deposit low');
    throw new RpcError(-32000, 'not sponsored: sponsorship is paused (paymaster deposit low)');
  }
  const ctx = parseContext(context)!;
  const r = await svc.reserve({ sender: op.sender, nonce: op.nonce, shortId: ctx.shortId, stage: ctx.stage, target: verdict.call.to,
    validUntil: now + svc.deps.limits.ttlSeconds, maxCostWei: verdict.cost, createsAccount: !!op.factory });
  if (!r.ok) { log('refused', r.reason); throw new RpcError(-32000, `not sponsored: ${REFUSED[r.reason]}`); }
  const fields = await signPaymasterFields(op, { paymaster: svc.address, chainId: CHAIN_ID, nowSeconds: now, ttlSeconds: svc.deps.limits.ttlSeconds, sign: svc.sign });
  log('signed', 'ok');
  return {
    paymaster: fields.paymaster, paymasterData: fields.paymasterData,
    paymasterVerificationGasLimit: fields.paymasterVerificationGasLimit, paymasterPostOpGasLimit: fields.paymasterPostOpGasLimit,
  };
}
