/**
 * ERC-4337 sponsorship policy (JEBI_PAYMASTER): which UserOperations JEBI's verifying paymaster
 * signs for (POST /api/paymaster, ERC-7677) and the private bundler relays (POST /api/bundler).
 * Pure; the chain, database and clock are injected and unit-tested.
 *
 * An operation is sponsorable only when it PROVABLY does one sponsorable JEBI call (web audit
 * P-1…P-5, contracts audit PM-01…03):
 *  1. EntryPoint v0.8 on GIWA Sepolia; no factory / initCode and no EIP-7702 authorization in the op;
 *  2. `sender`'s on-chain code is exactly `0xef0100 ‖ Simple7702Account` (read on the canonical RPC,
 *     fail closed) — so the account that validates and executes is the audited one;
 *  3. `callData` is exactly `execute(target, value, data)` (no batch, no trailing bytes, no
 *     non-canonical encoding) and (target, value, data) is byte-for-byte the call the server
 *     re-derives from the card named in the ERC-7677 `context` ({ card, stage }) for this sender —
 *     the same derivation as relayer sponsorship (no "any router entry point" shortcut);
 *  4. gas limits within small fixed caps, `paymasterPostOpGasLimit` = 0, priority fee ≤ tip cap,
 *     `maxFeePerGas` between the current basefee and min(2 × basefee + tip cap, ceiling), and the
 *     worst-case charge to the deposit (every gas limit × maxFeePerGas) ≤ maxOpCostWei;
 *  5. the sender is DOJANG-verified (unless disabled) and within the per-wallet and global daily caps,
 *     reserved atomically before signing (erc7677.ts).
 * Rules 3, 4 and 5 are the same for every EntryPoint. What differs (the EntryPoint, the gas caps and
 * how the account is proven) is a `UserOpProfile`: V08_PROFILE here, V09_PROFILE in userop-v09.ts.
 */
import type { Hex } from 'viem';
import {
  CHAIN_ID, ENTRY_POINT_V08, PAYMASTER_GAS, decodeExecuteStrict, isSimple7702Delegation,
  type DojangStatus, type RpcUserOperation, type TxPayload,
} from '@jebi/core';
import type { BlinkRow } from './call-logic';
import type { PaymasterLimits } from './config';

/** Fixed caps on the gas a sponsored operation may ask for, from the measured needs + margin. */
export const USEROP_CAPS = {
  /** JebiNFT.mint(to) with `_mint` costs ~70k inside Simple7702Account.execute. */
  callGasLimit: 200_000n,
  /** Simple7702Account.validateUserOp (ecrecover + nonce) ~ 40k. */
  verificationGasLimit: 150_000n,
  /** The bundle's own overhead (calldata, intrinsic share): 45k–100k. */
  preVerificationGas: 100_000n,
  minPreVerificationGas: 45_000n,
  /** VerifyingPaymaster.validatePaymasterUserOp (ecrecover) ~ 30k. */
  paymasterVerificationGasLimit: 100_000n,
  /** The paymaster returns an empty context: postOp never runs. */
  paymasterPostOpGasLimit: 0n,
} as const;

export type GasCaps = { readonly [K in keyof typeof USEROP_CAPS]: bigint };
type Refused = { ok: false; reason: string };

/** The parts of the policy that depend on the EntryPoint version and the account it serves. */
export interface UserOpProfile {
  version: string;
  entryPoint: Hex;
  /** The account's name in refusals. */
  account: string;
  caps: GasCaps;
  /** paymasterVerificationGasLimit quoted, and signed when the operation leaves it out. */
  paymasterVerificationGas: bigint;
  /** Factory / authorization fields, without I/O. null = acceptable. */
  checkInit: (op: RpcUserOperation) => Refused | null;
  /** The account that will validate and execute, read on chain now; fails closed. null = acceptable. */
  checkAccount: (op: RpcUserOperation, deps: UserOpPolicyDeps) => Promise<Refused | null>;
}

/** What the ERC-7677 `context` must carry: the card and the stage being run. */
export interface SponsorContext { shortId: string; stage: number }

export function parseContext(ctx: unknown): SponsorContext | null {
  const c = ctx as { card?: unknown; shortId?: unknown; stage?: unknown } | null;
  if (!c || typeof c !== 'object') return null;
  const shortId = typeof c.card === 'string' ? c.card : typeof c.shortId === 'string' ? c.shortId : null;
  const stage = typeof c.stage === 'string' && /^\d{1,2}$/.test(c.stage) ? Number(c.stage) : c.stage;
  if (!shortId || !/^[0-9a-z]{4,16}$/.test(shortId) || !Number.isInteger(stage) || (stage as number) < 0 || (stage as number) > 16) return null;
  return { shortId, stage: stage as number };
}

export interface UserOpPolicyDeps {
  limits: PaymasterLimits;
  now: () => bigint;
  /** Base fee of the latest block (wei); throws on RPC failure (→ refused). */
  baseFee: () => Promise<bigint>;
  /** eth_getCode on the canonical RPC; throws on failure (→ refused). */
  getCode: (address: Hex) => Promise<Hex | undefined>;
  /** v0.9 only: the ERC-1967 implementation slot, and EntryPoint.getNonce(sender, key). Throw on failure. */
  getImplementationSlot?: (address: Hex) => Promise<Hex | undefined>;
  getNonce?: (sender: Hex, key: bigint) => Promise<bigint>;
  dojang: (account: `0x${string}`) => Promise<DojangStatus>;
  loadCard: (shortId: string) => Promise<BlinkRow | null>;
  /** The relayer-path derivation (lib/sponsor.ts deriveSponsoredCall); throws if not sponsorable. */
  derive: (blink: BlinkRow, stage: number, account: `0x${string}`) => { tx: TxPayload };
}

export type UserOpVerdict = { ok: true; call: TxPayload; cost: bigint } | { ok: false; reason: string };

const big = (h: Hex | null | undefined): bigint => {
  if (h === undefined || h === null) return 0n;
  if (typeof h !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(h)) throw new Error('bad quantity');
  return BigInt(h);
};
const no = (reason: string): Refused => ({ ok: false, reason });

/** EntryPoint v0.8: an EOA delegated to Simple7702Account, no deployment in the operation. */
export const V08_PROFILE: UserOpProfile = {
  version: 'v0.8',
  entryPoint: ENTRY_POINT_V08,
  account: 'Simple7702Account',
  caps: USEROP_CAPS,
  paymasterVerificationGas: PAYMASTER_GAS.verificationGasLimit,
  checkInit: (op) => (op.factory || (op.factoryData && op.factoryData !== '0x')
    ? no('account deployment or in-op EIP-7702 authorization is not sponsored; delegate to Simple7702Account first') : null),
  checkAccount: async (op, deps) => {
    let code: Hex | undefined;
    try {
      code = await deps.getCode(op.sender);
    } catch {
      return no('could not read the sender account; try again');
    }
    return isSimple7702Delegation(code) ? null : no('sender must be an EOA delegated to Simple7702Account (EIP-7702)');
  },
};

/** Every gas the deposit may be charged for, times maxFeePerGas (EntryPoint prefund). */
export function worstCaseCost(op: RpcUserOperation): bigint {
  const gas = big(op.preVerificationGas) + big(op.verificationGasLimit) + big(op.callGasLimit)
    + big(op.paymasterVerificationGasLimit) + big(op.paymasterPostOpGasLimit);
  return gas * big(op.maxFeePerGas);
}

/** Structural and gas-limit checks that need no I/O. `stub`: placeholder gas values allowed. */
export function checkUserOpShape(op: RpcUserOperation, entryPoint: unknown, chainId: unknown, opts: { stub?: boolean; profile?: UserOpProfile } = {}): { ok: false; reason: string } | null {
  const { entryPoint: supported, version, caps: limit, checkInit } = opts.profile ?? V08_PROFILE;
  if (!op || typeof op !== 'object' || typeof op.sender !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(op.sender)) return no('invalid userOp');
  if (typeof entryPoint !== 'string' || entryPoint.toLowerCase() !== supported.toLowerCase()) return no(`unsupported entryPoint (JEBI sponsors EntryPoint ${version} ${supported} here)`);
  if (chainId === undefined || chainId === null || Number(chainId) !== CHAIN_ID) return no(`unsupported chain ${String(chainId)}`);
  const init = checkInit(op);
  if (init) return init;
  if (op.eip7702Auth) return no('in-op EIP-7702 authorization is not sponsored; delegate to Simple7702Account first');
  try {
    big(op.nonce);
    if (opts.stub) return null;
    const caps: [keyof RpcUserOperation, bigint][] = [
      ['callGasLimit', limit.callGasLimit], ['verificationGasLimit', limit.verificationGasLimit],
      ['preVerificationGas', limit.preVerificationGas], ['paymasterVerificationGasLimit', limit.paymasterVerificationGasLimit],
      ['paymasterPostOpGasLimit', limit.paymasterPostOpGasLimit],
    ];
    for (const [k, cap] of caps) if (big(op[k] as Hex) > cap) return no(`${k} above the sponsorship cap (${cap})`);
    if (big(op.preVerificationGas) < limit.minPreVerificationGas) return no(`preVerificationGas below ${limit.minPreVerificationGas}`);
    if (big(op.callGasLimit) === 0n || big(op.verificationGasLimit) === 0n) return no('gas limits must be set');
    if (big(op.maxPriorityFeePerGas) > big(op.maxFeePerGas)) return no('maxPriorityFeePerGas above maxFeePerGas');
  } catch {
    return no('malformed gas field');
  }
  return null;
}

/** Fee bounds against the current basefee, and the worst-case charge (web audit P-2, P-4, B-1). */
export function checkFees(op: RpcUserOperation, baseFee: bigint, limits: PaymasterLimits): { ok: false; reason: string } | { ok: true; cost: bigint } {
  let maxFee: bigint, tip: bigint;
  try { maxFee = big(op.maxFeePerGas); tip = big(op.maxPriorityFeePerGas); } catch { return no('malformed fee field'); }
  if (tip > limits.tipCap) return no(`maxPriorityFeePerGas above ${limits.tipCap} wei`);
  // Paid back to the bundler at min(maxFee, basefee + tip): it must cover the basefee with room for a rise.
  if (maxFee < (baseFee * 5n) / 4n + 1n) return no('maxFeePerGas below the current basefee: the operation could not be included');
  let ceiling = baseFee * 2n + limits.tipCap;
  if (ceiling > limits.maxFeeCeiling) ceiling = limits.maxFeeCeiling;
  if (maxFee > ceiling) return no(`maxFeePerGas above ${ceiling} wei (2 × basefee + ${limits.tipCap})`);
  const cost = worstCaseCost(op);
  if (cost > limits.maxOpCostWei) return no(`worst-case cost ${cost} wei above the per-operation limit ${limits.maxOpCostWei}`);
  return { ok: true, cost };
}

/**
 * The full policy, without the daily caps (those are reserved atomically by the caller).
 * `stub`: for pm_getPaymasterStubData (gas not yet estimated) — everything but gas and fees.
 */
export async function checkUserOp(
  op: RpcUserOperation, entryPoint: unknown, chainId: unknown, context: unknown, deps: UserOpPolicyDeps, opts: { stub?: boolean; profile?: UserOpProfile } = {},
): Promise<UserOpVerdict> {
  const profile = opts.profile ?? V08_PROFILE;
  const shape = checkUserOpShape(op, entryPoint, chainId, opts);
  if (shape) return shape;
  const ctx = parseContext(context);
  if (!ctx) return no('context must name the card and stage: { "card": "<shortId>", "stage": <n> }');
  const sender = op.sender.toLowerCase() as `0x${string}`;

  // 3. The call: exactly execute(target, value, data), equal to what the card derives for sender.
  const decoded = decodeExecuteStrict(op.callData);
  if (!decoded) return no(`callData must be exactly ${profile.account}.execute(target, value, data)`);
  const blink = await deps.loadCard(ctx.shortId).catch(() => null);
  if (!blink) return no('unknown card');
  let call: TxPayload;
  try {
    call = deps.derive(blink, ctx.stage, sender).tx;
  } catch (e) {
    return no(`this step is not sponsorable: ${(e as Error).message}`);
  }
  if (decoded.target.toLowerCase() !== call.to.toLowerCase() || decoded.value !== BigInt(call.value) || decoded.data.toLowerCase() !== call.data.toLowerCase()) {
    return no('callData is not the sponsorable call of this card step for this account');
  }
  if (decoded.target.toLowerCase() === sender) return no('an account may not call itself');

  // 2. The account, read now, fail closed.
  const account = await profile.checkAccount(op, deps);
  if (account) return account;

  // 4. Fees against reality.
  let cost = 0n;
  if (!opts.stub) {
    let baseFee: bigint;
    try {
      baseFee = await deps.baseFee();
    } catch {
      return no('could not read the gas price; try again');
    }
    const fees = checkFees(op, baseFee, deps.limits);
    if (!fees.ok) return fees;
    cost = fees.cost;
  }

  // 5. Who.
  if (deps.limits.requireDojang && !(await deps.dojang(sender).catch(() => ({ verified: false }))).verified) {
    return no('sponsored gas is for DOJANG-verified accounts');
  }
  return { ok: true, call, cost };
}
