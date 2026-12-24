/**
 * EntryPoint v0.9 submission: JEBI hands its OWN sponsored operations to GIWA's public bundler
 * (which browsers cannot call: no CORS) and reads the outcome from the chain. Pure; chain, database
 * and bundler are injected.
 *
 * Sending. Only an operation that carries a live JEBI paymaster signature, has a 'signed' row, and
 * passes the full policy again now is forwarded, once. The row is claimed with the userOpHash before
 * the request goes out. If the bundler's answer is lost the operation may be running, so the caller
 * gets the userOpHash as usual and the row stays in flight; nothing is ever sent a second time.
 *
 * Outcome. The bundler's receipt and success flag are not used. The only proof is the EntryPoint's
 * own UserOperationEvent, read from a receipt whose block is sealed (sealed-receipt.ts).
 */
import { decodeAbiParameters, numberToHex, size, type Hex } from 'viem';
import { CHAIN_ID, ENTRY_POINT_V09, decodeExecuteStrict, userOpHashV09, type RpcUserOperation } from '@jebi/core';
import { hasJebiSponsorship } from './bundler';
import { MAX_V09_TTL_SECONDS } from './config';
import { BundlerRefused, type BundlerClient } from './bundler-client';
import { RpcError } from './erc7677';
import { logEvent } from './log';
import { GRACE_SECONDS } from './reserve-v09';
import { lookupReceipt, type SealedReceiptClient } from './sealed-receipt';
import { checkUserOp, checkUserOpShape, type UserOpPolicyDeps } from './userop';
import { USEROP_CAPS_V09, V09_PROFILE, nonceKey } from './userop-v09';

/** keccak256("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)") */
export const USER_OP_EVENT = '0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f' as const;
/** A WebAuthn signature is about 700 bytes; authenticators may add fields to clientDataJSON. */
const MAX_SIGNATURE_BYTES = 2048;

export type RowStatus = 'signed' | 'sending' | 'submitted' | 'failed' | 'mined' | 'reverted' | 'expired';
export interface OpRow { id: string; account: string; nonce: Hex; shortId: string; stage: number; status: string; createdAt: Date; validUntil: Date | null }

export interface ChainLog { address: string; topics: readonly Hex[]; data: Hex }
export interface ChainReceipt { transactionHash: Hex; blockHash?: Hex | null; blockNumber: bigint; status: string; logs: readonly ChainLog[] }

export interface ChainReader extends SealedReceiptClient<ChainReceipt, unknown> {
  latestBlock(): Promise<{ number: bigint; timestamp: bigint }>;
  /** Transactions with the EntryPoint v0.9 UserOperationEvent for this hash, in this block range. */
  findEvent(userOpHash: Hex, fromBlock: bigint, toBlock: bigint): Promise<Hex[]>;
}

export interface BundlerV09Deps {
  policy: UserOpPolicyDeps;
  paymaster: Hex;
  paymasterSigner: Hex;
  sponsorableCalls: Set<string>;
  bundler: BundlerClient;
  chain: ChainReader;
  /** The newest row of this sender + nonce that JEBI signed. */
  findSigned: (sender: string, nonce: Hex) => Promise<OpRow | null>;
  /** 'signed' → 'sending' with the hash, atomically; false when it moved already or another one is in flight. */
  claim: (row: OpRow, userOpHash: Hex) => Promise<boolean>;
  /** Moves a row on. Never throws the caller off course: the chain stays the source of truth. */
  mark: (id: string, status: RowStatus) => Promise<void>;
  findByHash: (userOpHash: Hex) => Promise<OpRow | null>;
}

export type OpStatus =
  | { state: 'pending' | 'preconfirmed' | 'refused' | 'expired' | 'unknown' }
  | { state: 'sealed'; success: boolean; transactionHash: Hex; blockNumber: Hex; actualGasCost: Hex; actualGasUsed: Hex };

const OP_FIELDS = ['sender', 'nonce', 'factory', 'factoryData', 'callData', 'callGasLimit', 'verificationGasLimit', 'preVerificationGas', 'maxFeePerGas', 'maxPriorityFeePerGas', 'paymaster', 'paymasterVerificationGasLimit', 'paymasterPostOpGasLimit', 'paymasterData', 'signature'] as const;
/** The known fields only, empty ones left out: nothing else reaches the bundler. */
function wireOp(op: RpcUserOperation): Record<string, Hex> {
  const out: Record<string, Hex> = {};
  for (const k of OP_FIELDS) {
    const v = op[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'string' || !/^0x[0-9a-fA-F]*$/.test(v)) throw new RpcError(-32602, `invalid ${k}`);
    out[k] = v;
  }
  return out;
}
const isHash = (h: unknown): h is Hex => typeof h === 'string' && /^0x[0-9a-fA-F]{64}$/.test(h);

export async function handleBundlerV09Rpc(method: string, params: unknown[], deps: BundlerV09Deps): Promise<unknown> {
  switch (method) {
    case 'eth_chainId': return numberToHex(CHAIN_ID);
    case 'eth_supportedEntryPoints': return [ENTRY_POINT_V09];
    case 'jebi_getUserOperationGasPrice': return gasPrice(deps);
    case 'eth_estimateUserOperationGas': return estimate(params[0] as RpcUserOperation, params[1], deps);
    case 'eth_sendUserOperation': return send(params[0] as RpcUserOperation, params[1], deps);
    case 'jebi_getUserOperationStatus':
      if (!isHash(params[0])) throw new RpcError(-32602, 'invalid userOpHash');
      return (await operationStatus(params[0], deps)).status;
    case 'eth_getUserOperationReceipt': {
      if (!isHash(params[0])) throw new RpcError(-32602, 'invalid userOpHash');
      const { status, receipt, event } = await operationStatus(params[0], deps);
      if (status.state !== 'sealed' || !receipt || !event) return null; // the wallet keeps polling
      return jsonHex({
        userOpHash: params[0], entryPoint: ENTRY_POINT_V09, sender: event.sender, paymaster: event.paymaster, nonce: event.nonce,
        success: event.success, actualGasCost: event.actualGasCost, actualGasUsed: event.actualGasUsed, logs: receipt.logs, receipt,
      });
    }
    default: throw new RpcError(-32601, `method ${method} not supported`);
  }
}

const jsonHex = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? numberToHex(x) : x)));

/** Fees the policy accepts: the bundler's tip (within JEBI's cap) and 2 × basefee + tip. */
async function gasPrice(deps: BundlerV09Deps) {
  const { tipCap, maxFeeCeiling } = deps.policy.limits;
  let baseFee: bigint, tip: bigint;
  try {
    const [b, t] = await Promise.all([deps.policy.baseFee(), deps.bundler.request('rundler_maxPriorityFeePerGas', [])]);
    if (typeof t !== 'string' || !/^0x[0-9a-fA-F]{1,32}$/.test(t)) throw new Error('bad tip');
    baseFee = b; tip = BigInt(t);
  } catch {
    throw new RpcError(-32603, 'could not read the gas price; try again');
  }
  if (tip > tipCap) throw new RpcError(-32000, 'not sponsored: the network\'s priority fee is above JEBI\'s limit right now');
  // The policy allows up to 2 × basefee + tipCap, so a basefee that falls a little does not refuse this.
  let maxFee = baseFee * 2n + tip;
  if (maxFee > maxFeeCeiling) maxFee = maxFeeCeiling;
  return { maxFeePerGas: numberToHex(maxFee), maxPriorityFeePerGas: numberToHex(tip) };
}

/** The bundler's own estimate, after the cheap checks, and only when it fits JEBI's caps. */
async function estimate(op: RpcUserOperation, entryPoint: unknown, deps: BundlerV09Deps) {
  const refuse = (reason: string): never => { throw new RpcError(-32602, `not a sponsorable JEBI operation: ${reason}`); };
  const shape = checkUserOpShape(op, entryPoint, CHAIN_ID, { stub: true, profile: V09_PROFILE });
  if (shape) refuse(shape.reason);
  const call = decodeExecuteStrict(op.callData);
  if (!call || call.value !== 0n || !deps.sponsorableCalls.has(`${call.target.toLowerCase()}:${call.data.slice(0, 10).toLowerCase()}`)) return refuse('callData must be execute() of a sponsorable block');
  if (op.paymaster && op.paymaster.toLowerCase() !== deps.paymaster.toLowerCase()) refuse('another paymaster');
  const wire = wireOp(op);
  checkSignatureSize(op);
  const account = await V09_PROFILE.checkAccount(op, deps.policy);
  if (account) refuse(account.reason);
  let r: Record<string, unknown>;
  try {
    r = (await deps.bundler.request('eth_estimateUserOperationGas', [wire, ENTRY_POINT_V09])) as Record<string, unknown>;
  } catch (e) {
    if (e instanceof BundlerRefused) throw new RpcError(e.code, `gas estimate refused: ${e.message}`);
    throw new RpcError(-32603, 'could not estimate gas right now; try again');
  }
  const out: Record<string, Hex> = {};
  for (const k of ['preVerificationGas', 'verificationGasLimit', 'callGasLimit'] as const) {
    const v = r?.[k];
    if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{1,16}$/.test(v)) throw new RpcError(-32603, 'could not estimate gas right now; try again');
    if (BigInt(v) > USEROP_CAPS_V09[k]) throw new RpcError(-32000, `not sponsored: ${k} above the sponsorship cap (${USEROP_CAPS_V09[k]})`);
    out[k] = v as Hex;
  }
  if (BigInt(out.preVerificationGas) < USEROP_CAPS_V09.minPreVerificationGas) out.preVerificationGas = numberToHex(USEROP_CAPS_V09.minPreVerificationGas);
  return out;
}

function checkSignatureSize(op: RpcUserOperation) {
  if (typeof op.signature !== 'string' || !/^0x([0-9a-fA-F]{2})+$/.test(op.signature) || size(op.signature) > MAX_SIGNATURE_BYTES) throw new RpcError(-32602, 'invalid account signature');
}

async function send(op: RpcUserOperation, entryPoint: unknown, deps: BundlerV09Deps): Promise<Hex> {
  const log = (decision: string, reason: string, extra: Record<string, string> = {}) =>
    logEvent('bundler_decision', { entryPoint: 'v0.9', decision, reason, sender: typeof op?.sender === 'string' ? op.sender.toLowerCase() : null, ...extra }, decision === 'sent' ? 'info' : 'warn');
  if (!op || typeof op !== 'object' || typeof op.sender !== 'string' || typeof op.nonce !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(op.nonce)) throw new RpcError(-32602, 'invalid userOp');
  const wire = wireOp(op);
  checkSignatureSize(op);
  // Cheapest first: our own signature over exactly this operation.
  if (!(await hasJebiSponsorship(op, deps, Number(deps.policy.now())))) {
    log('refused', 'no live JEBI paymaster signature');
    throw new RpcError(-32602, 'JEBI only submits operations with a live JEBI paymaster signature');
  }
  const row = await deps.findSigned(op.sender, op.nonce);
  if (!row) { log('refused', 'not signed by this service'); throw new RpcError(-32602, 'this operation was not signed by this JEBI service'); }
  if (row.status !== 'signed') { log('refused', 'duplicate'); throw new RpcError(-32602, 'this operation was already sent; poll its status'); }
  // The SAME policy as signing, now.
  const v = await checkUserOp(op, entryPoint, CHAIN_ID, { card: row.shortId, stage: row.stage }, deps.policy, { profile: V09_PROFILE });
  if (!v.ok) { log('refused', v.reason); throw new RpcError(-32602, `not a sponsorable JEBI operation: ${v.reason}`); }
  const userOpHash = userOpHashV09(op, CHAIN_ID);
  if (!(await deps.claim(row, userOpHash))) {
    log('refused', 'duplicate or another operation in flight');
    throw new RpcError(-32602, 'this operation was already sent, or this account has another operation in flight');
  }
  // From here the operation may exist outside JEBI. Only a clear "no" from the bundler is an error.
  try {
    await deps.bundler.send(wire, ENTRY_POINT_V09);
  } catch (e) {
    if (e instanceof BundlerRefused) {
      log('refused', `bundler: ${e.message}`, { userOpHash });
      await deps.mark(row.id, 'failed').catch(() => {});
      throw new RpcError(e.code, `the bundler refused the operation: ${e.message}`);
    }
    log('unknown', 'no usable answer from the bundler', { userOpHash });
    return userOpHash; // stays 'sending': the status comes from the chain
  }
  await deps.mark(row.id, 'submitted').catch(() => {});
  log('sent', 'ok', { userOpHash });
  return userOpHash;
}

interface OpEvent { sender: Hex; paymaster: Hex; nonce: bigint; success: boolean; actualGasCost: bigint; actualGasUsed: bigint }

/** The EntryPoint v0.9 event for this operation in a receipt, or null. */
export function readOpEvent(receipt: { logs: readonly ChainLog[] }, userOpHash: Hex): OpEvent | null {
  const l = receipt.logs.find((x) => x.address.toLowerCase() === ENTRY_POINT_V09.toLowerCase() && x.topics[0] === USER_OP_EVENT && x.topics[1]?.toLowerCase() === userOpHash.toLowerCase());
  if (!l) return null;
  const [nonce, success, actualGasCost, actualGasUsed] = decodeAbiParameters([{ type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }], l.data);
  return { sender: `0x${l.topics[2].slice(26)}`, paymaster: `0x${l.topics[3].slice(26)}`, nonce, success, actualGasCost, actualGasUsed };
}

/**
 * Where an operation stands, from the chain. The signature's end bounds the search. Once a row is sent
 * it is never signed again, so the event can only be in blocks between `validUntil` minus the longest
 * lifetime and `validUntil`; GIWA makes exactly one block per second, which gives the block range. An
 * RPC error leaves the answer at 'pending', never at a result.
 */
export async function operationStatus(userOpHash: Hex, deps: BundlerV09Deps): Promise<{ status: OpStatus; receipt?: ChainReceipt; event?: OpEvent }> {
  const row = await deps.findByHash(userOpHash);
  if (!row) return { status: { state: 'unknown' } };
  const waiting: OpStatus = { state: row.status === 'failed' ? 'refused' : 'pending' };
  try {
    const latest = await deps.chain.latestBlock();
    const validUntil = BigInt(Math.floor((row.validUntil ?? row.createdAt).getTime() / 1000));
    const blockAt = (time: bigint) => { const n = latest.number - (latest.timestamp - time); return n < 0n ? 0n : n < latest.number ? n : latest.number; };
    const from = blockAt(validUntil - BigInt(MAX_V09_TTL_SECONDS) - 60n);
    const to = blockAt(validUntil + 60n);

    for (const hash of await deps.chain.findEvent(userOpHash, from, to)) {
      const found = await lookupReceipt(deps.chain, hash);
      if (found.state === 'preconfirmed') return { status: { state: 'preconfirmed' } };
      if (found.state !== 'sealed') continue;
      const event = readOpEvent(found.receipt, userOpHash);
      if (!event) continue;
      const settled = event.success ? 'mined' : 'reverted';
      if (row.status !== settled) await deps.mark(row.id, settled).catch(() => {});
      return {
        status: {
          state: 'sealed', success: event.success, transactionHash: found.receipt.transactionHash, blockNumber: numberToHex(found.receipt.blockNumber),
          actualGasCost: numberToHex(event.actualGasCost), actualGasUsed: numberToHex(event.actualGasUsed),
        },
        receipt: found.receipt, event,
      };
    }
    // No event. That is only proof once the signature is over AND the account's nonce was not used.
    if (latest.timestamp > validUntil + BigInt(GRACE_SECONDS)) {
      const current = await deps.policy.getNonce!(row.account as Hex, nonceKey(row.nonce));
      if (current > BigInt(row.nonce)) return { status: { state: 'unknown' } };
      if (row.status === 'failed') return { status: { state: 'refused' } };
      if (row.status !== 'expired') await deps.mark(row.id, 'expired').catch(() => {});
      return { status: { state: 'expired' } };
    }
    return { status: waiting };
  } catch {
    return { status: waiting };
  }
}
