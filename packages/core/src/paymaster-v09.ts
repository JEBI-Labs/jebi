/**
 * EntryPoint v0.9 on GIWA Sepolia: the official GIWA smart account (passkey or address owners), its
 * factory, and JebiPaymasterV09. Pure helpers shared by the server policy, the passkey UI and tests.
 *
 * What v0.9 keeps from v0.8 and is reused from ./paymaster: the packed operation layout
 * (`packUserOp`), `execute(address,uint256,bytes)` (`decodeExecuteStrict`), and the paymaster's
 * signed hash and data layout (`verifyingPaymasterHash`, `encodePaymasterData`).
 *
 * What v0.9 changes: `paymasterAndData` may end with `signature ‖ uint16 length ‖ magic`, and that
 * trailing signature is left out of `userOpHash`. JEBI does not use it: anyone could swap those bytes
 * under the same hash. JebiPaymasterV09 refuses the suffix, and so does `userOpHashV09` here, so a
 * JEBI operation always hashes every byte of `paymasterAndData`, as in v0.8.
 */
import {
  concat, decodeFunctionData, encodeAbiParameters, encodeFunctionData, getContractAddress,
  hashTypedData, keccak256, parseAbi, size, slice, type Hex,
} from 'viem';
import { packUserOp, type RpcUserOperation } from './paymaster';

export const ENTRY_POINT_V09 = '0x433709009B8330FDa32311DF1C2AFA402eD8D009' as const;
/** GIWASmartAccountFactory (explorer-verified, not upgradeable). Only EntryPoint v0.9 can make it create. */
export const GIWA_ACCOUNT_FACTORY = '0x9134AAFC7E4C01db5626e1369A0b1f2AEfaC9a16' as const;
/** The GIWASmartAccount implementation every factory account starts with. Accounts can upgrade (UUPS). */
export const GIWA_ACCOUNT_IMPLEMENTATION = '0x9134AA10e788Db0f5846e7eEf26584eE964F3189' as const;
/** GIWASmartAccountFactory.initCodeHash(): solady's ERC-1967 proxy of the implementation above. */
export const GIWA_ACCOUNT_INIT_CODE_HASH = '0x2763036c37cb3cb5e398af66fbe9f36c6a3341ad7d8454f7b0488f2851252711' as const;
/** The ERC-1967 implementation slot. */
export const ERC1967_IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc' as const;
/** The exact runtime code of a factory account: solady LibClone's minimal ERC-1967 proxy. */
export const GIWA_ACCOUNT_PROXY_CODE = concat([
  '0x363d3d373d3d363d7f', ERC1967_IMPLEMENTATION_SLOT, '0x545af43d6000803e6038573d6000fd5b3d6000f3',
]);
/** The marker of the v0.9 trailing paymaster signature (never used by JEBI). */
export const PAYMASTER_SIGNATURE_MAGIC = '0x22e325a297439656' as const;
/** Owners a sponsored new account may start with: the passkey, plus one more (a backup key). */
export const MAX_NEW_ACCOUNT_OWNERS = 2;

export const GIWA_ACCOUNT_FACTORY_ABI = parseAbi([
  'function createAccount(bytes[] owners, uint256 nonce) returns (address account)',
  'function getAddress(bytes[] owners, uint256 nonce) view returns (address)',
  'function initCodeHash() view returns (bytes32)',
]);

/** The 64-byte owner of a passkey: abi.encode(x, y). */
export function passkeyOwner(x: Hex, y: Hex): Hex {
  return encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }], [x, y]);
}

/** True for an owner the factory accepts and that somebody controls: a public key or a non-zero address. */
export function isAccountOwner(owner: unknown): owner is Hex {
  if (typeof owner !== 'string' || !/^0x[0-9a-fA-F]*$/.test(owner)) return false;
  if (size(owner as Hex) === 64) return BigInt(slice(owner as Hex, 0, 32)) !== 0n && BigInt(slice(owner as Hex, 32)) !== 0n;
  return size(owner as Hex) === 32 && BigInt(owner) !== 0n && BigInt(owner) < 1n << 160n;
}

/** GIWASmartAccountFactory.getAddress(owners, salt), computed locally (CREATE2). */
export function giwaAccountAddress(owners: readonly Hex[], salt: bigint): Hex {
  return getContractAddress({
    opcode: 'CREATE2', from: GIWA_ACCOUNT_FACTORY, bytecodeHash: GIWA_ACCOUNT_INIT_CODE_HASH,
    salt: keccak256(encodeAbiParameters([{ type: 'bytes[]' }, { type: 'uint256' }], [owners, salt])),
  });
}

/** `factory` and `factoryData` of an operation that creates the account. */
export function giwaAccountFactoryArgs(owners: readonly Hex[], salt: bigint): { factory: Hex; factoryData: Hex } {
  return { factory: GIWA_ACCOUNT_FACTORY, factoryData: encodeFunctionData({ abi: GIWA_ACCOUNT_FACTORY_ABI, functionName: 'createAccount', args: [owners, salt] }) };
}

/** Strict decode of `createAccount(owners, salt)`: the bytes must re-encode to the same factoryData. */
export function decodeCreateAccountStrict(factoryData: unknown): { owners: readonly Hex[]; salt: bigint } | null {
  try {
    if (typeof factoryData !== 'string' || !/^0x[0-9a-fA-F]*$/.test(factoryData)) return null;
    const d = decodeFunctionData({ abi: GIWA_ACCOUNT_FACTORY_ABI, data: factoryData as Hex });
    if (d.functionName !== 'createAccount') return null;
    const [owners, salt] = d.args as readonly [readonly Hex[], bigint];
    if (giwaAccountFactoryArgs(owners, salt).factoryData.toLowerCase() !== factoryData.toLowerCase()) return null;
    return { owners, salt };
  } catch {
    return null;
  }
}

/** True when `code` is exactly the factory's proxy (the implementation is in a storage slot: check it too). */
export function isGiwaAccountProxy(code: Hex | undefined | null): boolean {
  return typeof code === 'string' && code.toLowerCase() === GIWA_ACCOUNT_PROXY_CODE.toLowerCase();
}

/** True when the ERC-1967 slot value is exactly the known implementation, with clean upper bytes. */
export function isGiwaAccountImplementation(slotValue: Hex | undefined | null): boolean {
  return typeof slotValue === 'string' && /^0x[0-9a-fA-F]{64}$/.test(slotValue)
    && BigInt(slotValue) === BigInt(GIWA_ACCOUNT_IMPLEMENTATION);
}

/** True when these bytes would be read by EntryPoint v0.9 as carrying a trailing paymaster signature. */
export function hasTrailingPaymasterSignature(data: Hex | null | undefined): boolean {
  return !!data && size(data) >= 10 && slice(data, size(data) - 8).toLowerCase() === PAYMASTER_SIGNATURE_MAGIC;
}

/**
 * EntryPoint v0.9 getUserOpHash (EIP-712, domain ERC4337 / 1). Throws on a trailing paymaster
 * signature and on an in-op EIP-7702 initCode: JEBI signs neither, and their hashes differ.
 */
export function userOpHashV09(op: RpcUserOperation, chainId: number): Hex {
  const p = packUserOp(op);
  if (hasTrailingPaymasterSignature(p.paymasterAndData)) throw new Error('trailing paymaster signature is not supported');
  if (p.initCode.toLowerCase().startsWith('0x7702')) throw new Error('EIP-7702 initCode is not supported');
  return hashTypedData({
    domain: { name: 'ERC4337', version: '1', chainId, verifyingContract: ENTRY_POINT_V09 },
    types: {
      PackedUserOperation: [
        { name: 'sender', type: 'address' }, { name: 'nonce', type: 'uint256' }, { name: 'initCode', type: 'bytes' },
        { name: 'callData', type: 'bytes' }, { name: 'accountGasLimits', type: 'bytes32' },
        { name: 'preVerificationGas', type: 'uint256' }, { name: 'gasFees', type: 'bytes32' }, { name: 'paymasterAndData', type: 'bytes' },
      ],
    },
    primaryType: 'PackedUserOperation',
    message: p,
  });
}

/** What a passkey returns for a WebAuthn assertion whose challenge is the userOpHash. */
export interface PasskeyAssertion {
  authenticatorData: Hex;
  clientDataJSON: string;
  /** Index of `"challenge"` / `"type"` in clientDataJSON; found when left out. */
  challengeIndex?: bigint;
  typeIndex?: bigint;
  r: Hex;
  s: Hex;
}

const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const word = (v: bigint) => `0x${v.toString(16).padStart(64, '0')}` as Hex;

/** GIWASmartAccount's signature wrapper: abi.encode((ownerIndex, signatureData)). */
export function wrapAccountSignature(ownerIndex: number, signatureData: Hex): Hex {
  return encodeAbiParameters(
    [{ type: 'tuple', components: [{ name: 'ownerIndex', type: 'uint256' }, { name: 'signatureData', type: 'bytes' }] }],
    [{ ownerIndex: BigInt(ownerIndex), signatureData }],
  );
}

/** The account signature of a passkey owner. `s` is moved to the lower half (the account refuses high-s). */
export function encodePasskeySignature(a: PasskeyAssertion, ownerIndex = 0): Hex {
  const s = BigInt(a.s);
  return wrapAccountSignature(ownerIndex, encodeAbiParameters(
    [{
      type: 'tuple', components: [
        { name: 'authenticatorData', type: 'bytes' }, { name: 'clientDataJSON', type: 'string' },
        { name: 'challengeIndex', type: 'uint256' }, { name: 'typeIndex', type: 'uint256' },
        { name: 'r', type: 'bytes32' }, { name: 's', type: 'bytes32' },
      ],
    }],
    [{
      authenticatorData: a.authenticatorData, clientDataJSON: a.clientDataJSON,
      challengeIndex: a.challengeIndex ?? BigInt(a.clientDataJSON.indexOf('"challenge"')),
      typeIndex: a.typeIndex ?? BigInt(a.clientDataJSON.indexOf('"type"')),
      r: word(BigInt(a.r)), s: word(s > P256_N / 2n ? P256_N - s : s),
    }],
  ));
}
