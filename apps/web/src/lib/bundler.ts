/**
 * The restricted private bundler (JEBI_RELAYER_KEY + JEBI_PAYMASTER): ERC-4337 JSON-RPC for
 * JEBI-sponsored operations only. It is NOT a general bundler. An operation is sent only when
 * (web audit B-1…B-3):
 *  - it carries a live JEBI paymaster signature over exactly this operation;
 *  - JEBI signed it for a card step (the SponsoredCall row written at signing) and the SAME policy
 *    would sign it now: sender code re-read, call re-derived, fees against the current basefee
 *    (so the relayer is refunded at least what it pays per gas);
 *  - it is not a duplicate: the signed row is claimed with its userOpHash in one atomic update
 *    before anything is sent, and a sender has at most one operation in flight;
 *  - the simulation passes; then handleOps goes out through the single-writer nonce manager with an
 *    explicit gas limit (the op's limits + overhead) and the op's own fees.
 * eth_estimateUserOperationGas returns fixed limits for the sponsorable call (no eth_estimateGas,
 * so it cannot be used to amplify RPC load), after the cheap checks, and is rate limited.
 */
import { decodeAbiParameters, numberToHex, recoverMessageAddress, slice, type Hex } from 'viem';
import {
  CHAIN_ID, ENTRY_POINT_V08, PAYMASTER_GAS, decodeExecuteStrict, isSimple7702Delegation, packUserOp, verifyingPaymasterHash,
  type PackedUserOperation, type RpcUserOperation,
} from '@jebi/core';
import { checkUserOp, checkUserOpShape, USEROP_CAPS, type UserOpPolicyDeps } from './userop';
import { RpcError } from './erc7677';
import { logEvent } from './log';

export interface SignedOpRow { id: string; shortId: string; stage: number; status: string }

export interface BundlerDeps {
  policy: UserOpPolicyDeps;
  paymaster: Hex;
  paymasterSigner: Hex;
  /** Fixed (target:selector) keys of sponsorable blocks, for the cheap estimate check. */
  sponsorableCalls: Set<string>;
  /** EntryPoint.getUserOpHash. */
  userOpHash: (op: PackedUserOperation) => Promise<Hex>;
  /** The row JEBI wrote when it signed this sender + nonce, or null. */
  findSigned: (sender: string, nonce: string) => Promise<SignedOpRow | null>;
  /**
   * Atomically moves the row from 'signed' to 'sending' with its userOpHash, if (and only if) it is
   * still 'signed' and the sender has nothing else in flight. False → duplicate or busy.
   */
  claim: (row: SignedOpRow, sender: string, userOpHash: Hex) => Promise<boolean>;
  /** eth_call handleOps from the relayer; throws with the revert reason. */
  simulate: (op: PackedUserOperation) => Promise<void>;
  /** Sends handleOps([op], relayer) with this gas and these fees (nonce manager); returns the tx hash. */
  send: (op: PackedUserOperation, gas: bigint, fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }, refId: string) => Promise<Hex>;
  markSubmitted: (id: string, txHash: Hex) => Promise<void>;
  markFailed: (id: string) => Promise<void>;
  find: (userOpHash: Hex) => Promise<{ txHash: Hex } | null>;
  receipt: (txHash: Hex) => Promise<{ status: string; logs: { address: string; topics: Hex[]; data: Hex }[]; [k: string]: unknown } | null>;
}

/** Checks that `op` carries a live JEBI paymaster signature for exactly this operation. */
export async function hasJebiSponsorship(op: RpcUserOperation, deps: Pick<BundlerDeps, 'paymaster' | 'paymasterSigner'>, nowSeconds: number): Promise<boolean> {
  if (!op || typeof op.paymaster !== 'string' || op.paymaster.toLowerCase() !== deps.paymaster.toLowerCase()) return false;
  if (typeof op.paymasterData !== 'string' || !/^0x[0-9a-fA-F]*$/.test(op.paymasterData) || op.paymasterData.length !== 2 + 128 + 130) return false;
  try {
    const [validUntil, validAfter] = decodeAbiParameters([{ type: 'uint48' }, { type: 'uint48' }], slice(op.paymasterData, 0, 64));
    if (Number(validUntil) === 0 || Number(validUntil) <= nowSeconds || Number(validAfter) > nowSeconds) return false;
    const signature = slice(op.paymasterData, 64);
    const hash = verifyingPaymasterHash(op, deps.paymaster, CHAIN_ID, Number(validUntil), Number(validAfter));
    return (await recoverMessageAddress({ message: { raw: hash }, signature })).toLowerCase() === deps.paymasterSigner.toLowerCase();
  } catch {
    return false;
  }
}

const USER_OP_EVENT = '0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f';
/** handleOps overhead on top of the op's own limits (intrinsic gas, calldata, loop). */
export const HANDLE_OPS_OVERHEAD = 60_000n;
/** What eth_estimateUserOperationGas answers (the sponsorable mint, measured, plus margin). */
export const ESTIMATE = {
  preVerificationGas: 80_000n, verificationGasLimit: 120_000n, callGasLimit: 160_000n,
  paymasterVerificationGasLimit: PAYMASTER_GAS.verificationGasLimit, paymasterPostOpGasLimit: 0n,
} as const;

const big = (h: Hex | null | undefined) => (h ? BigInt(h) : 0n);

export async function handleBundlerRpc(method: string, params: unknown[], deps: BundlerDeps): Promise<unknown> {
  switch (method) {
    case 'eth_chainId':
      return numberToHex(CHAIN_ID);
    case 'eth_supportedEntryPoints':
      return [ENTRY_POINT_V08];
    case 'eth_estimateUserOperationGas': {
      const [op, ep] = params as [RpcUserOperation, string];
      const shape = checkUserOpShape(op, ep, CHAIN_ID, { stub: true });
      if (shape && !shape.ok) throw new RpcError(-32602, `not a sponsorable JEBI operation: ${shape.reason}`);
      const call = decodeExecuteStrict(op.callData);
      const selector = call && call.data.length >= 10 ? call.data.slice(0, 10).toLowerCase() : '';
      if (!call || call.value !== 0n || !deps.sponsorableCalls.has(`${call.target.toLowerCase()}:${selector}`)) {
        throw new RpcError(-32602, 'not a sponsorable JEBI operation: callData must be execute() of a sponsorable block');
      }
      let code: Hex | undefined;
      try { code = await deps.policy.getCode(op.sender); } catch { throw new RpcError(-32603, 'could not read the sender account'); }
      if (!isSimple7702Delegation(code)) throw new RpcError(-32602, 'not a sponsorable JEBI operation: sender must be delegated to Simple7702Account');
      return Object.fromEntries(Object.entries(ESTIMATE).map(([k, v]) => [k, numberToHex(v)]));
    }
    case 'eth_sendUserOperation': {
      const [op, ep] = params as [RpcUserOperation, string];
      const log = (decision: string, reason: string, extra: Record<string, string> = {}) =>
        logEvent('bundler_decision', { decision, reason, sender: typeof op?.sender === 'string' ? op.sender.toLowerCase() : null, ...extra }, decision === 'sent' ? 'info' : 'warn');
      if (!op || typeof op !== 'object' || typeof op.sender !== 'string' || typeof op.nonce !== 'string') throw new RpcError(-32602, 'invalid userOp');
      // Cheapest first: our own signature over exactly this operation.
      if (!(await hasJebiSponsorship(op, deps, Number(deps.policy.now())))) {
        log('refused', 'no live JEBI paymaster signature');
        throw new RpcError(-32602, 'this private bundler only relays operations sponsored by the JEBI paymaster');
      }
      const row = await deps.findSigned(op.sender, op.nonce);
      if (!row) { log('refused', 'not signed by this service'); throw new RpcError(-32602, 'this operation was not signed by this JEBI service'); }
      if (row.status !== 'signed') { log('refused', 'duplicate'); throw new RpcError(-32602, 'this operation was already sent'); }
      // The SAME policy as signing, now: sender code, call re-derivation, fees vs the current basefee.
      const v = await checkUserOp(op, ep, CHAIN_ID, { card: row.shortId, stage: row.stage }, deps.policy);
      if (!v.ok) { log('refused', v.reason); throw new RpcError(-32602, `not a sponsorable JEBI operation: ${v.reason}`); }
      const packed = packUserOp(op);
      const userOpHash = await deps.userOpHash(packed);
      if (!(await deps.claim(row, op.sender, userOpHash))) {
        log('refused', 'duplicate or another operation in flight');
        throw new RpcError(-32602, 'this operation was already sent, or this account has another operation in flight');
      }
      try {
        await deps.simulate(packed);
      } catch (e) {
        await deps.markFailed(row.id);
        log('failed', 'simulation');
        throw new RpcError(-32500, `simulation failed: ${(e as Error).message.split('\n')[0].slice(0, 200)}`);
      }
      const gas = big(op.preVerificationGas) + big(op.verificationGasLimit) + big(op.callGasLimit)
        + big(op.paymasterVerificationGasLimit) + big(op.paymasterPostOpGasLimit) + HANDLE_OPS_OVERHEAD;
      const ceiling = USEROP_CAPS.preVerificationGas + USEROP_CAPS.verificationGasLimit + USEROP_CAPS.callGasLimit
        + USEROP_CAPS.paymasterVerificationGasLimit + HANDLE_OPS_OVERHEAD;
      let txHash: Hex;
      try {
        txHash = await deps.send(packed, gas > ceiling ? ceiling : gas, { maxFeePerGas: big(op.maxFeePerGas), maxPriorityFeePerGas: big(op.maxPriorityFeePerGas) }, row.id);
      } catch {
        await deps.markFailed(row.id);
        log('failed', 'send');
        throw new RpcError(-32603, 'the bundler could not send the operation; try again later');
      }
      await deps.markSubmitted(row.id, txHash);
      log('sent', 'ok', { userOpHash, txHash });
      return userOpHash;
    }
    case 'eth_getUserOperationReceipt': {
      const [hash] = params as [Hex];
      if (typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new RpcError(-32602, 'invalid userOpHash');
      const row = await deps.find(hash);
      if (!row) return null;
      const rc = await deps.receipt(row.txHash);
      if (!rc) return null;
      const ev = rc.logs.find((l) => l.address.toLowerCase() === ENTRY_POINT_V08.toLowerCase() && l.topics[0] === USER_OP_EVENT && l.topics[1]?.toLowerCase() === hash.toLowerCase());
      if (!ev) return null;
      const [nonce, success, actualGasCost, actualGasUsed] = decodeAbiParameters(
        [{ type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }], ev.data);
      return {
        userOpHash: hash, entryPoint: ENTRY_POINT_V08,
        sender: `0x${ev.topics[2].slice(26)}`, paymaster: `0x${ev.topics[3].slice(26)}`,
        nonce: numberToHex(nonce), success, actualGasCost: numberToHex(actualGasCost), actualGasUsed: numberToHex(actualGasUsed),
        logs: rc.logs, receipt: rc,
      };
    }
    default:
      throw new RpcError(-32601, `method ${method} not supported by the JEBI private bundler`);
  }
}
