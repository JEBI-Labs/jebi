/**
 * JebiPaymaster — the eth-infinitism VerifyingPaymaster on EntryPoint v0.8 (GIWA Sepolia).
 * The paymaster pays a UserOperation's gas when `paymasterData` carries a signature from the
 * JEBI verifying signer over `getHash(userOp, validUntil, validAfter)`. This module mirrors that
 * hash off chain, builds `paymasterData`, and decodes Simple7702Account call data for the policy.
 * Used by POST /api/paymaster (ERC-7677), POST /api/bundler and contracts/scripts/sponsored-userop.ts.
 */
import {
  concat, decodeFunctionData, encodeAbiParameters, encodeFunctionData, keccak256, pad, parseAbi, numberToHex,
  type Hex,
} from 'viem';

export const ENTRY_POINT_V08 = '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108' as const;
/** eth-infinitism Simple7702Account (v0.8) on GIWA Sepolia: what an EOA delegates to. */
export const SIMPLE_7702_ACCOUNT = '0xe6Cae83BdE06E4c305530e199D7217f42808555B' as const;

/** ERC-7677 / ERC-4337 RPC shape of a v0.7+ UserOperation (hex quantities). */
export interface RpcUserOperation {
  sender: Hex;
  nonce: Hex;
  factory?: Hex | null;
  factoryData?: Hex | null;
  callData: Hex;
  callGasLimit: Hex;
  verificationGasLimit: Hex;
  preVerificationGas: Hex;
  maxFeePerGas: Hex;
  maxPriorityFeePerGas: Hex;
  paymaster?: Hex | null;
  paymasterVerificationGasLimit?: Hex | null;
  paymasterPostOpGasLimit?: Hex | null;
  paymasterData?: Hex | null;
  signature?: Hex;
  eip7702Auth?: unknown;
}

/** The on-chain PackedUserOperation tuple. */
export interface PackedUserOperation {
  sender: Hex;
  nonce: bigint;
  initCode: Hex;
  callData: Hex;
  accountGasLimits: Hex;
  preVerificationGas: bigint;
  gasFees: Hex;
  paymasterAndData: Hex;
  signature: Hex;
}

export const ENTRY_POINT_ABI = parseAbi([
  'struct PackedUserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }',
  'function handleOps(PackedUserOperation[] ops, address beneficiary)',
  'function getUserOpHash(PackedUserOperation userOp) view returns (bytes32)',
  'function getNonce(address sender, uint192 key) view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function depositTo(address account) payable',
  'event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)',
  'error FailedOp(uint256 opIndex, string reason)',
  'error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)',
]);

export const VERIFYING_PAYMASTER_ABI = parseAbi([
  'struct PackedUserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }',
  'function getHash(PackedUserOperation userOp, uint48 validUntil, uint48 validAfter) view returns (bytes32)',
  'function verifyingSigner() view returns (address)',
  'function getDeposit() view returns (uint256)',
  'function deposit() payable',
  'function owner() view returns (address)',
  'function entryPoint() view returns (address)',
]);

/** Simple7702Account / BaseAccount (v0.8) entry points. */
export const SIMPLE_ACCOUNT_ABI = parseAbi([
  'function execute(address target, uint256 value, bytes data)',
  'function executeBatch((address target, uint256 value, bytes data)[] calls)',
]);

const big = (h: Hex | null | undefined) => (h ? BigInt(h) : 0n);
const u128 = (v: bigint) => pad(numberToHex(v), { size: 16 });

/** Paymaster gas limits the endpoint quotes and signs over. */
export const PAYMASTER_GAS = { verificationGasLimit: 100_000n, postOpGasLimit: 0n } as const;

/** Packs an RPC UserOperation the way EntryPoint v0.7/v0.8 does. */
export function packUserOp(op: RpcUserOperation): PackedUserOperation {
  const initCode = op.factory ? concat([op.factory, op.factoryData ?? '0x']) : '0x';
  const accountGasLimits = concat([u128(big(op.verificationGasLimit)), u128(big(op.callGasLimit))]);
  const gasFees = concat([u128(big(op.maxPriorityFeePerGas)), u128(big(op.maxFeePerGas))]);
  const paymasterAndData = op.paymaster
    ? concat([op.paymaster, u128(big(op.paymasterVerificationGasLimit)), u128(big(op.paymasterPostOpGasLimit)), op.paymasterData ?? '0x'])
    : '0x';
  return {
    sender: op.sender, nonce: big(op.nonce), initCode, callData: op.callData, accountGasLimits,
    preVerificationGas: big(op.preVerificationGas), gasFees, paymasterAndData, signature: op.signature ?? '0x',
  };
}

/**
 * VerifyingPaymaster.getHash, off chain: keccak256(abi.encode(sender, nonce, keccak(initCode),
 * keccak(callData), accountGasLimits, paymasterGasLimits, preVerificationGas, gasFees, chainId,
 * paymaster, validUntil, validAfter)). `paymasterGasLimits` is paymasterAndData[20:52] as uint256.
 */
export function verifyingPaymasterHash(op: RpcUserOperation, paymaster: Hex, chainId: number, validUntil: number, validAfter: number): Hex {
  const p = packUserOp({ ...op, paymaster, paymasterData: '0x' });
  const pmGas = BigInt(concat([u128(big(op.paymasterVerificationGasLimit)), u128(big(op.paymasterPostOpGasLimit))]));
  return keccak256(encodeAbiParameters(
    [
      { type: 'address' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' },
      { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' },
      { type: 'uint48' }, { type: 'uint48' },
    ],
    [
      p.sender, p.nonce, keccak256(p.initCode), keccak256(p.callData), p.accountGasLimits as Hex,
      pmGas, p.preVerificationGas, p.gasFees as Hex, BigInt(chainId), paymaster, validUntil, validAfter,
    ],
  ));
}

/** paymasterData = abi.encode(validUntil, validAfter) ‖ signature. */
export function encodePaymasterData(validUntil: number, validAfter: number, signature: Hex): Hex {
  return concat([encodeAbiParameters([{ type: 'uint48' }, { type: 'uint48' }], [validUntil, validAfter]), signature]);
}

/** A well-formed dummy signature for stub data (gas estimation): 65 bytes, valid v. */
export const STUB_PAYMASTER_SIGNATURE: Hex = `0x${'ff'.repeat(64)}1c`;

export interface DecodedCall { target: Hex; value: bigint; data: Hex }

/** The calls a Simple7702Account UserOperation makes, or null if callData is anything else. */
export function decodeAccountCalls(callData: Hex): DecodedCall[] | null {
  try {
    const d = decodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, data: callData });
    if (d.functionName === 'execute') {
      const [target, value, data] = d.args as readonly [Hex, bigint, Hex];
      return [{ target, value, data }];
    }
    return (d.args[0] as readonly { target: Hex; value: bigint; data: Hex }[]).map((c) => ({ target: c.target, value: c.value, data: c.data }));
  } catch {
    return null;
  }
}

/** EIP-7702 delegation designator: the code an EOA has while delegated to `impl` (0xef0100 ‖ impl). */
export function delegationDesignator(impl: Hex): Hex {
  return `0xef0100${impl.slice(2).toLowerCase()}` as Hex;
}

/** True when `code` (eth_getCode) is exactly a delegation to Simple7702Account v0.8. */
export function isSimple7702Delegation(code: Hex | undefined | null): boolean {
  return typeof code === 'string' && code.toLowerCase() === delegationDesignator(SIMPLE_7702_ACCOUNT);
}

/**
 * Strict decode of a Simple7702Account `execute(target, value, data)` (web audit P-1/P-5): exactly
 * that selector, and the bytes must re-encode to the identical callData (no trailing bytes, no
 * non-canonical offsets). executeBatch and anything else → null.
 */
export function decodeExecuteStrict(callData: Hex): DecodedCall | null {
  try {
    if (typeof callData !== 'string' || !/^0x[0-9a-fA-F]*$/.test(callData)) return null;
    const d = decodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, data: callData });
    if (d.functionName !== 'execute') return null;
    const [target, value, data] = d.args as readonly [Hex, bigint, Hex];
    const again = encodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, functionName: 'execute', args: [target, value, data] });
    if (again.toLowerCase() !== callData.toLowerCase()) return null;
    return { target, value, data };
  } catch {
    return null;
  }
}

export interface PaymasterFields {
  paymaster: Hex;
  paymasterData: Hex;
  paymasterVerificationGasLimit: Hex;
  paymasterPostOpGasLimit: Hex;
  validUntil: number;
}

/**
 * Signs JEBI's sponsorship of `op` (the logic POST /api/paymaster and the on-chain proof share):
 * fills the paymaster gas limits (the op's own if present, else PAYMASTER_GAS), hashes like
 * VerifyingPaymaster.getHash, and has `sign` produce an EIP-191 signature over that hash.
 */
export async function signPaymasterFields(
  op: RpcUserOperation,
  opts: { paymaster: Hex; chainId: number; nowSeconds: number; ttlSeconds?: number; sign: (hash: Hex) => Promise<Hex> },
): Promise<PaymasterFields> {
  const validUntil = opts.nowSeconds + (opts.ttlSeconds ?? 600);
  const validAfter = 0;
  const paymasterVerificationGasLimit = op.paymasterVerificationGasLimit ?? numberToHex(PAYMASTER_GAS.verificationGasLimit);
  const paymasterPostOpGasLimit = op.paymasterPostOpGasLimit ?? numberToHex(PAYMASTER_GAS.postOpGasLimit);
  const hash = verifyingPaymasterHash({ ...op, paymasterVerificationGasLimit, paymasterPostOpGasLimit }, opts.paymaster, opts.chainId, validUntil, validAfter);
  const signature = await opts.sign(hash);
  return { paymaster: opts.paymaster, paymasterData: encodePaymasterData(validUntil, validAfter, signature), paymasterVerificationGasLimit, paymasterPostOpGasLimit, validUntil };
}
