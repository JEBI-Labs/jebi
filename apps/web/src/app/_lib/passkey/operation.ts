/**
 * The one operation a passkey account may be asked to sign on a card: run this card's free block for
 * itself, paid by a paymaster. The browser builds the call from its own copy of the block registry,
 * checks the finished operation again, and hashes it itself. No hash or call data comes from the server.
 */
import {
  blockCreatorParams, blockRegistry, blockUserParams, buildBlockTx, CHAIN_ID, decodeCreateAccountStrict, decodeExecuteStrict, encodePasskeySignature,
  GIWA_ACCOUNT_FACTORY, giwaAccountAddress, giwaAccountFactoryArgs, passkeyOwner, SIMPLE_ACCOUNT_ABI, sponsorableProblem, userOpHashV09,
  type BlockDef, type CallGetResponse, type RpcUserOperation,
} from "@jebi/core";
import { encodeFunctionData, hexToBigInt, isAddress, numberToHex, size, slice, zeroAddress, type Hex } from "viem";
import type { PublicKey } from "./keys";

/** Every JEBI passkey account is the first one of its key, so the address follows from the key alone. */
const SALT = 0n;

export const accountOf = (key: PublicKey): Hex => giwaAccountAddress([passkeyOwner(key.x, key.y)], SALT);

export interface CardCall { block: BlockDef; target: Hex; data: Hex }

/** The card's call for `account`, or null when a passkey account cannot run this card. */
export function cardCall(meta: Pick<CallGetResponse, "stages" | "creator">, account: Hex): CardCall | null {
  const stages = meta.stages ?? [];
  const block = stages.length === 1 && stages[0].blockId ? blockRegistry.get(stages[0].blockId) : undefined;
  if (!block?.sponsorable || sponsorableProblem(block) || block.chainId !== CHAIN_ID) return null;
  // Nothing typed and nothing set by the creator: the call is fully known here.
  if (blockUserParams(block).length || blockCreatorParams(block).length) return null;
  const tx = buildBlockTx(block, { creatorParams: {}, userParams: {}, account, creator: meta.creator.address, now: 0n });
  if (tx.value !== "0" || (stages[0].target && stages[0].target.toLowerCase() !== tx.to.toLowerCase())) return null;
  return { block, target: tx.to, data: tx.data };
}

/** Gas placeholders until the server has estimated. */
const UNSET: Pick<RpcUserOperation, "callGasLimit" | "verificationGasLimit" | "preVerificationGas"> = { callGasLimit: "0x0", verificationGasLimit: "0x0", preVerificationGas: "0x0" };

export function draftOperation(args: { key: PublicKey; call: CardCall; nonce: bigint; deployed: boolean; fees: { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex } }): RpcUserOperation {
  const owners = [passkeyOwner(args.key.x, args.key.y)];
  return {
    sender: accountOf(args.key),
    nonce: numberToHex(args.nonce),
    ...(args.deployed ? {} : giwaAccountFactoryArgs(owners, SALT)),
    callData: encodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, functionName: "execute", args: [args.call.target, 0n, args.call.data] }),
    ...UNSET,
    ...args.fees,
  };
}

/** A signature of the right shape and usual length, for gas estimation only. */
export function dummySignature(rpId: string, origin: string): Hex {
  const challenge = "A".repeat(43);
  return encodePasskeySignature({
    authenticatorData: `0x${"11".repeat(32)}1d00000000`,
    // Browsers may add fields after these; a little room keeps the estimate from being short.
    clientDataJSON: JSON.stringify({ type: "webauthn.get", challenge, origin: origin || `https://${rpId}`, crossOrigin: false, extra: "x".repeat(96) }),
    r: `0x${"7f".repeat(32)}`, s: `0x${"3f".repeat(32)}`,
  });
}

/**
 * GIWA's own SDK always asks for at least this much for a passkey account: an estimate made with a
 * placeholder signature can come out too low. It is also JEBI's cap. Unused gas is not charged.
 */
const PASSKEY_VERIFICATION_GAS = 800_000n;

export function withGas(op: RpcUserOperation, gas: { preVerificationGas: Hex; verificationGasLimit: Hex; callGasLimit: Hex }): RpcUserOperation {
  const verification = BigInt(gas.verificationGasLimit);
  return { ...op, ...gas, verificationGasLimit: numberToHex(verification > PASSKEY_VERIFICATION_GAS ? verification : PASSKEY_VERIFICATION_GAS) };
}

/** No sponsored card run comes near these; a server answer above them is not signed. */
const MAX_GAS = 2_000_000n;
const MAX_FEE_WEI = 1_000_000_000n;
const MAX_SPONSOR_SECONDS = 3600;

export class UnsafeOperation extends Error {}

/** When the paymaster's signature ends (unix seconds): the first word of paymasterData. */
export function sponsoredUntil(op: RpcUserOperation): number {
  const d = op.paymasterData;
  if (!d || size(d) < 64) throw new UnsafeOperation("no sponsorship in the operation");
  const until = hexToBigInt(slice(d, 0, 32));
  if (until > 0xffffffffffffn) throw new UnsafeOperation("bad sponsorship lifetime");
  return Number(until);
}

/**
 * Decodes the finished operation and throws unless it is exactly what the page showed: this account,
 * this one call with no ETH, this passkey as the only owner of a new account, and somebody else paying.
 * Returns the hash to sign, computed here.
 */
export function checkedHash(op: RpcUserOperation, expected: { key: PublicKey; call: CardCall; nonce: bigint; deployed: boolean }, nowSeconds: number): Hex {
  const refuse = (why: string): never => { throw new UnsafeOperation(why); };
  const account = accountOf(expected.key);
  if (op.sender.toLowerCase() !== account.toLowerCase()) refuse("another account");
  if (BigInt(op.nonce) !== expected.nonce) refuse("another nonce");
  const call = decodeExecuteStrict(op.callData);
  if (!call || call.value !== 0n || call.target.toLowerCase() !== expected.call.target.toLowerCase() || call.data.toLowerCase() !== expected.call.data.toLowerCase()) refuse("another call");
  if (expected.deployed) {
    if (op.factory || op.factoryData) refuse("an unexpected account creation");
  } else {
    const made = decodeCreateAccountStrict(op.factoryData);
    if (op.factory?.toLowerCase() !== GIWA_ACCOUNT_FACTORY.toLowerCase() || !made || made.salt !== SALT || made.owners.length !== 1
      || made.owners[0].toLowerCase() !== passkeyOwner(expected.key.x, expected.key.y).toLowerCase()) refuse("another account owner");
  }
  if (op.eip7702Auth) refuse("an unexpected delegation");
  // Without a paymaster the account itself would pay.
  if (!op.paymaster || !isAddress(op.paymaster, { strict: false }) || op.paymaster === zeroAddress) refuse("nobody pays the gas");
  const until = sponsoredUntil(op);
  if (until <= nowSeconds || until > nowSeconds + MAX_SPONSOR_SECONDS) refuse("the sponsorship is not valid now");
  const gas = [op.callGasLimit, op.verificationGasLimit, op.preVerificationGas, op.paymasterVerificationGasLimit ?? "0x0", op.paymasterPostOpGasLimit ?? "0x0"].map(BigInt);
  if (gas.some((g) => g > MAX_GAS) || gas[0] === 0n || BigInt(op.maxFeePerGas) > MAX_FEE_WEI) refuse("unusual gas values");
  return userOpHashV09(op, CHAIN_ID);
}
