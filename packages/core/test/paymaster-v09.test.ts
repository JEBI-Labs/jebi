import { describe, expect, it } from 'vitest';
import { concat, encodeFunctionData, keccak256, numberToHex, pad, parseAbi, slice, type Hex } from 'viem';
import { getUserOperationHash } from 'viem/account-abstraction';
import {
  ENTRY_POINT_V09, GIWA_ACCOUNT_FACTORY, GIWA_ACCOUNT_IMPLEMENTATION, GIWA_ACCOUNT_INIT_CODE_HASH, GIWA_ACCOUNT_PROXY_CODE, PAYMASTER_SIGNATURE_MAGIC,
  decodeCreateAccountStrict, encodePasskeySignature, giwaAccountAddress, giwaAccountFactoryArgs, hasTrailingPaymasterSignature,
  isAccountOwner, isGiwaAccountImplementation, isGiwaAccountProxy, passkeyOwner, userOpHashV09,
} from '../src/paymaster-v09';
import { SIMPLE_ACCOUNT_ABI, encodePaymasterData, verifyingPaymasterHash, type RpcUserOperation } from '../src/paymaster';
import { JEBI_NFT_ADDRESS } from '../src/blocks.seed';

const X = `0x${'11'.repeat(32)}` as Hex, Y = `0x${'22'.repeat(32)}` as Hex;
const OWNERS = [passkeyOwner(X, Y)];
const SENDER = '0xA1F272D241a5405252Cd2D9D81A2525A1fC16e42' as Hex;
const PM = '0x00000000000000000000000000000000abcd0909' as const;
const call = encodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, functionName: 'execute', args: [JEBI_NFT_ADDRESS, 0n, encodeFunctionData({ abi: parseAbi(['function mint(address)']), functionName: 'mint', args: [SENDER] })] });
const op: RpcUserOperation = {
  sender: SENDER, nonce: '0x0', ...giwaAccountFactoryArgs(OWNERS, 0n), callData: call,
  callGasLimit: numberToHex(100_000n), verificationGasLimit: numberToHex(400_000n), preVerificationGas: numberToHex(62_000n),
  maxFeePerGas: numberToHex(200_586n), maxPriorityFeePerGas: numberToHex(100_000n),
  paymaster: PM, paymasterVerificationGasLimit: numberToHex(50_000n), paymasterPostOpGasLimit: '0x0',
  paymasterData: encodePaymasterData(1_800_000_120, 0, `0x${'ab'.repeat(64)}1b`), signature: '0x',
};

describe('EntryPoint v0.9 hashes (vectors read from GIWA Sepolia on 2026-12-22)', () => {
  it('account address = GIWASmartAccountFactory.getAddress', () => {
    expect(giwaAccountAddress(OWNERS, 0n)).toBe(SENDER);
    expect(giwaAccountAddress(OWNERS, 7n)).toBe('0xA216e20a9d291E3A96645888b4A961D7083dD213');
  });
  it('userOpHash = EntryPoint.getUserOpHash = viem, with and without account creation', () => {
    expect(userOpHashV09(op, 91342)).toBe('0x8f24a9a4f2a5c156472756fc8e5bc86ffc85addd423d4f1a18c6d703e5166f2c');
    const { factory: _f, factoryData: _d, ...deployed } = op;
    expect(userOpHashV09({ ...deployed, nonce: '0x5' }, 91342)).toBe('0x2352506db25542e03eb657e6881788d631608b695e530c202de45b166976440f');
    const big = (h?: Hex | null) => BigInt(h ?? 0);
    expect(getUserOperationHash({
      chainId: 91342, entryPointAddress: ENTRY_POINT_V09, entryPointVersion: '0.9',
      userOperation: {
        sender: op.sender, nonce: 0n, factory: op.factory!, factoryData: op.factoryData!, callData: op.callData, signature: '0x',
        callGasLimit: big(op.callGasLimit), verificationGasLimit: big(op.verificationGasLimit), preVerificationGas: big(op.preVerificationGas),
        maxFeePerGas: big(op.maxFeePerGas), maxPriorityFeePerGas: big(op.maxPriorityFeePerGas), paymaster: PM,
        paymasterVerificationGasLimit: big(op.paymasterVerificationGasLimit), paymasterPostOpGasLimit: 0n, paymasterData: op.paymasterData!,
      },
    })).toBe('0x8f24a9a4f2a5c156472756fc8e5bc86ffc85addd423d4f1a18c6d703e5166f2c');
  });
  it('the paymaster digest = JebiPaymasterV09.getHash (its bytecode run on GIWA with eth_call)', () => {
    expect(verifyingPaymasterHash(op, PM, 91342, 1_800_000_120, 0)).toBe('0xf4004ad37cea012b7d55ac813ae28034eb9b743e413a9e409e026ddb1f27a814');
  });
  it('every byte of the paymaster signature changes userOpHash; the trailing form is refused', () => {
    const flipped = concat([slice(op.paymasterData!, 0, 128), '0x1c']);
    expect(userOpHashV09({ ...op, paymasterData: flipped }, 91342)).not.toBe('0x8f24a9a4f2a5c156472756fc8e5bc86ffc85addd423d4f1a18c6d703e5166f2c');
    const trailing = concat([op.paymasterData!, '0x0041', PAYMASTER_SIGNATURE_MAGIC]);
    expect(hasTrailingPaymasterSignature(trailing)).toBe(true);
    expect(hasTrailingPaymasterSignature(op.paymasterData)).toBe(false);
    expect(() => userOpHashV09({ ...op, paymasterData: trailing }, 91342)).toThrow('trailing');
    expect(() => userOpHashV09({ ...op, factory: '0x7702000000000000000000000000000000000000' }, 91342)).toThrow('7702');
  });
});

describe('GIWA smart accounts', () => {
  it('createAccount decodes strictly: one encoding only', () => {
    const { factory, factoryData } = giwaAccountFactoryArgs(OWNERS, 3n);
    expect(factory).toBe(GIWA_ACCOUNT_FACTORY);
    expect(decodeCreateAccountStrict(factoryData)).toEqual({ owners: OWNERS, salt: 3n });
    for (const bad of [concat([factoryData, '0x00']), slice(factoryData, 0, 100), concat(['0x12345678', slice(factoryData, 4)]), '0x', undefined, 'x']) expect(decodeCreateAccountStrict(bad)).toBeNull();
  });
  it('owners: a public key or a non-zero address', () => {
    expect(isAccountOwner(OWNERS[0])).toBe(true);
    expect(isAccountOwner(pad(GIWA_ACCOUNT_FACTORY))).toBe(true);
    for (const bad of [pad('0x0'), passkeyOwner(pad('0x0'), Y), `0x${'ff'.repeat(32)}`, GIWA_ACCOUNT_FACTORY, '0x', null]) expect(isAccountOwner(bad)).toBe(false);
  });
  it('recognises the factory\'s proxy and the original implementation only', () => {
    // The proxy code and the pinned init code hash agree: solady's constructor returns exactly this code.
    expect(keccak256(concat(['0x603d3d8160223d3973', GIWA_ACCOUNT_IMPLEMENTATION, '0x60095155f3', GIWA_ACCOUNT_PROXY_CODE]))).toBe(GIWA_ACCOUNT_INIT_CODE_HASH);
    expect(isGiwaAccountProxy(GIWA_ACCOUNT_PROXY_CODE.toUpperCase().replace('0X', '0x') as Hex)).toBe(true);
    for (const bad of [concat([GIWA_ACCOUNT_PROXY_CODE, '0x00']), '0x', undefined, `0xef0100${'11'.repeat(20)}`]) expect(isGiwaAccountProxy(bad as Hex)).toBe(false);
    expect(isGiwaAccountImplementation(pad(GIWA_ACCOUNT_IMPLEMENTATION))).toBe(true);
    for (const bad of [pad(GIWA_ACCOUNT_FACTORY), `0x01${pad(GIWA_ACCOUNT_IMPLEMENTATION).slice(4)}`, '0x', undefined]) expect(isGiwaAccountImplementation(bad as Hex)).toBe(false);
  });
  it('a passkey signature with high s is moved to the lower half, and the indexes are found', () => {
    const n = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
    const base = { authenticatorData: `0x${'00'.repeat(37)}` as Hex, clientDataJSON: '{"type":"webauthn.get","challenge":"AA","origin":"https://jebi.app"}', r: '0x01' as Hex };
    const low = encodePasskeySignature({ ...base, s: '0x05' });
    expect(encodePasskeySignature({ ...base, s: numberToHex(n - 5n) })).toBe(low);
    expect(encodePasskeySignature({ ...base, s: '0x05', challengeIndex: 23n, typeIndex: 1n })).toBe(low);
  });
});
