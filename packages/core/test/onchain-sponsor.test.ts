import { describe, it, expect } from 'vitest';
import { encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, recoverMessageAddress, recoverTypedDataAddress, stringToBytes, toFunctionSelector } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  canonicalJson, blockSpecHash, blockSelector, registryEntryOf, registryBlockId, onchainInfo, ZERO_SELECTOR,
  proposalBlockId, UnverifiableRegistryRecords, readCuratedRegistryBlocks, readAllRegistryBlocks,
} from '../src/onchain';
import { sponsoredCallTypedData, calldataHash, randomSponsorNonce, SPONSOR_DOMAIN_BASE, sponsorSalt } from '../src/sponsor';
import {
  packUserOp, verifyingPaymasterHash, encodePaymasterData, signPaymasterFields, decodeAccountCalls, SIMPLE_ACCOUNT_ABI,
  type RpcUserOperation,
} from '../src/paymaster';
import { blockRegistry } from '../src/registry';
import { validateBlockDef, sponsorableProblem, type BlockDef } from '../src/blocks';
import { JEBI_NFT_ADDRESS } from '../src/blocks.seed';

const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as const;
const signer = privateKeyToAccount(KEY);

describe('canonical JSON and spec hashes', () => {
  it('sorts keys at every level, drops undefined, keeps arrays in order', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: undefined, x: 'q' }], c: null } })).toBe('{"a":{"c":null,"d":[3,{"x":"q","z":1}]},"b":1}');
  });
  it('hash = keccak256(canonical JSON); field order does not matter', () => {
    const a = { id: 'x', n: 1 };
    expect(blockSpecHash(a)).toBe(keccak256(stringToBytes('{"id":"x","n":1}')));
    expect(blockSpecHash({ n: 1, id: 'x' })).toBe(blockSpecHash(a));
  });
  it('registry entries for the seed: fixed targets carry the selector, creator targets are zero', () => {
    const mint = registryEntryOf(blockRegistry.get('jebi.nft.mint')!, 'https://jebi.test/');
    expect(mint).toEqual({
      slug: 'jebi.nft.mint', target: JEBI_NFT_ADDRESS, selector: toFunctionSelector('function mint(address to)'), ethSend: false,
      chainId: 91342n, specHash: blockSpecHash(blockRegistry.get('jebi.nft.mint')), uri: 'https://jebi.test/api/registry/jebi.nft.mint',
    });
    const ammora = registryEntryOf(blockRegistry.get('ammora.curve.buy')!, '');
    expect(ammora.target).toBe('0x0000000000000000000000000000000000000000');
    expect(ammora.selector).toBe(ZERO_SELECTOR);
    expect(blockSelector(blockRegistry.get('jebi.eth.transfer')!)).toBe(ZERO_SELECTOR);
    expect(registryEntryOf(blockRegistry.get('giwa.bridge.deposit-eth')!, '').chainId).toBe(11155111n);
    expect(registryBlockId('jebi.nft.mint')).toBe(keccak256(stringToBytes('jebi.nft.mint')));
    expect(registryEntryOf(blockRegistry.get('jebi.eth.transfer')!, '').ethSend).toBe(false); // creator target
    const p = proposalBlockId('jebi.nft.mint', signer.address);
    expect(p).toBe(keccak256(encodeAbiParameters([{ type: 'string' }, { type: 'address' }], ['jebi.nft.mint', signer.address])));
    expect(p).not.toBe(registryBlockId('jebi.nft.mint'));
  });
  it('fails closed: an unreadable registry reports every block unverifiable', () => {
    const b = blockRegistry.get('jebi.nft.mint')!;
    const none = new UnverifiableRegistryRecords();
    expect(onchainInfo(b, none.get(b.id))).toEqual({ registered: false, status: 'unverifiable', registrant: null, specHashMatches: false });
  });
  it('readCuratedRegistryBlocks pages Verified + Revoked and keeps only curated ids', async () => {
    const b = blockRegistry.get('jebi.nft.mint')!;
    const rec = (slug: string, status: number) => ({ slug, target: JEBI_NFT_ADDRESS, selector: blockSelector(b), chainId: 91342n, status, registrant: signer.address, specHash: blockSpecHash(b), uri: '' });
    const pages: Record<number, [string[], unknown[]]> = {
      2: [[registryBlockId('a.b.c'), proposalBlockId('jebi.nft.mint', signer.address)], [rec('a.b.c', 2), rec('jebi.nft.mint', 2)]],
      3: [[registryBlockId('d.e.f')], [rec('d.e.f', 3)]],
      1: [[proposalBlockId('x.y.z', signer.address)], [rec('x.y.z', 1)]],
    };
    const calls: string[] = [];
    const client = {
      async readContract({ functionName, args }: { functionName: string; args?: readonly unknown[] }) {
        calls.push(`${functionName}(${(args ?? []).join(',')})`);
        const status = Number(args?.[0]);
        if (functionName === 'blockCount') return BigInt(pages[status][0].length);
        if (functionName === 'blocksPage') return pages[status];
        throw new Error(functionName);
      },
    };
    const curated = await readCuratedRegistryBlocks(client, signer.address);
    expect(curated.map((r) => r.slug).sort()).toEqual(['a.b.c', 'd.e.f']); // the verified proposal is not curated trust
    expect(calls.some((c) => c.startsWith('blockCount(1'))).toBe(false); // proposals are never read for trust
    const all = await readAllRegistryBlocks(client, signer.address);
    expect(all.map((r) => r.slug)).toEqual(['a.b.c', 'jebi.nft.mint', 'd.e.f', 'x.y.z']);
  });
  it('onchainInfo: registered, status and spec match', () => {
    const b = blockRegistry.get('jebi.nft.mint')!;
    const rec = { slug: b.id, target: JEBI_NFT_ADDRESS, selector: blockSelector(b), chainId: 91342n, status: 2, registrant: signer.address, specHash: blockSpecHash(b), uri: '' };
    expect(onchainInfo(b, rec)).toEqual({ registered: true, status: 'verified', registrant: signer.address, specHashMatches: true });
    expect(onchainInfo(b, { ...rec, specHash: keccak256('0x01') }).specHashMatches).toBe(false);
    expect(onchainInfo(b, { ...rec, status: 3 }).status).toBe('revoked');
    expect(onchainInfo(b, undefined)).toEqual({ registered: false, status: 'none', registrant: null, specHashMatches: false });
  });
});

describe('sponsorable blocks', () => {
  it('exactly jebi.nft.mint in the seed', () => {
    expect(blockRegistry.blocks.filter((b) => b.sponsorable).map((b) => b.id)).toEqual(['jebi.nft.mint']);
  });
  it('the reason every other seed block cannot be sponsorable', () => {
    const reasons = Object.fromEntries(blockRegistry.blocks.filter((b) => !b.sponsorable).map((b) => [b.id, sponsorableProblem(b)]));
    expect(reasons['jebi.eth.transfer']).toMatch(/ETH/);
    expect(reasons['jebi.names.claim']).toMatch(/builtin/);
    expect(reasons['ammora.curve.buy']).toMatch(/tokens/);
    expect(reasons['giwa.faucet.test-token']).toMatch(/beneficiary/);
    expect(reasons['sae.teth.claim']).toMatch(/beneficiary/);
  });
  it('validation refuses sponsorable on a block that takes ETH or has no explicit beneficiary', () => {
    const t = blockRegistry.get('jebi.eth.transfer')!;
    expect(() => validateBlockDef({ ...t, sponsorable: true } as BlockDef)).toThrow('cannot be sponsorable');
    const f = blockRegistry.get('giwa.faucet.test-token')!;
    expect(() => validateBlockDef({ ...f, sponsorable: true } as BlockDef)).toThrow('beneficiary');
  });
});

describe('SponsoredCall typed data', () => {
  it('signs and recovers with the JEBI domain on GIWA Sepolia, bound to one deployment (web audit S-4)', async () => {
    const msg = {
      card: 'ab12cd34', stage: 0n, account: signer.address, target: JEBI_NFT_ADDRESS,
      dataHash: calldataHash('0x6a627842'), nonce: 7n, deadline: 2_000_000_000n,
    };
    const salt = sponsorSalt('https://jebi-app.onrender.com/');
    expect(salt).toBe(sponsorSalt('https://jebi-app.onrender.com'));
    const typed = sponsoredCallTypedData(msg, salt);
    expect(typed.domain).toEqual({ name: 'JEBI', version: '2', chainId: 91342, verifyingContract: '0x7E05B723abf92141474b7cF6d54c4447828c6f65', salt });
    expect(SPONSOR_DOMAIN_BASE.chainId).toBe(91342);
    const sig = await signer.signTypedData(typed);
    expect(await recoverTypedDataAddress({ ...typed, signature: sig })).toBe(signer.address);
    // Any field change breaks it.
    expect(await recoverTypedDataAddress({ ...sponsoredCallTypedData({ ...msg, stage: 1n }, salt), signature: sig })).not.toBe(signer.address);
    // …and so does another deployment's salt.
    expect(await recoverTypedDataAddress({ ...sponsoredCallTypedData(msg, sponsorSalt('https://other.example')), signature: sig })).not.toBe(signer.address);
  });
  it('random nonces are distinct 64-bit values', () => {
    const a = randomSponsorNonce();
    expect(a).not.toBe(randomSponsorNonce());
    expect(a < 1n << 64n).toBe(true);
  });
});

describe('VerifyingPaymaster hash and paymasterData', () => {
  // getHash() called on the deployed paymaster 0xaEA4…99f7 on GIWA Sepolia returned exactly this.
  const op: RpcUserOperation = {
    sender: '0x47e1b767a90A8F1a52a17f2BfDfF1468F266dC86', nonce: '0x5', callData: '0xb61d27f6', factory: null,
    callGasLimit: '0x30d40', verificationGasLimit: '0x186a0', preVerificationGas: '0xc350',
    maxFeePerGas: '0x1e8480', maxPriorityFeePerGas: '0xf4240',
    paymaster: '0xaEA41Ae820ef9d1e93d37EDfD42467D1732199f7', paymasterVerificationGasLimit: '0x186a0', paymasterPostOpGasLimit: '0x0',
    paymasterData: '0x', signature: '0x',
  };
  it('matches the on-chain getHash', () => {
    expect(verifyingPaymasterHash(op, op.paymaster!, 91342, 1795960000, 0)).toBe('0xbbc6a2c4d86abbda5020fd00a4246c31a149153be1aec0c674c4c11d462a679a');
  });
  it('packs gas fields like EntryPoint v0.8', () => {
    const p = packUserOp(op);
    expect(p.accountGasLimits).toBe(`0x${'186a0'.padStart(32, '0')}${'30d40'.padStart(32, '0')}`);
    expect(p.gasFees).toBe(`0x${'f4240'.padStart(32, '0')}${'1e8480'.padStart(32, '0')}`);
    expect(p.paymasterAndData.toLowerCase()).toBe(`0xaea41ae820ef9d1e93d37edfd42467d1732199f7${'186a0'.padStart(32, '0')}${'0'.repeat(32)}`);
    expect(p.initCode).toBe('0x');
  });
  it('signPaymasterFields: abi.encode(validUntil, validAfter) ‖ an EIP-191 signature by the signer over the hash', async () => {
    const f = await signPaymasterFields({ ...op, paymasterVerificationGasLimit: undefined, paymasterPostOpGasLimit: undefined }, {
      paymaster: op.paymaster!, chainId: 91342, nowSeconds: 1_000, ttlSeconds: 600, sign: (hash) => signer.signMessage({ message: { raw: hash } }),
    });
    expect(f.validUntil).toBe(1_600);
    expect(f.paymasterVerificationGasLimit).toBe('0x186a0');
    expect(f.paymasterData.length).toBe(2 + 128 + 130);
    const hash = verifyingPaymasterHash({ ...op, ...f }, op.paymaster!, 91342, 1_600, 0);
    expect(await recoverMessageAddress({ message: { raw: hash }, signature: `0x${f.paymasterData.slice(2 + 128)}` })).toBe(signer.address);
    expect(f.paymasterData.slice(0, 130)).toBe(encodePaymasterData(1_600, 0, '0x').slice(0, 130));
  });
  it('decodes Simple7702Account execute / executeBatch call data, and nothing else', () => {
    const mint = encodeFunctionData({ abi: parseAbi(['function mint(address to)']), functionName: 'mint', args: [signer.address] });
    const one = encodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, functionName: 'execute', args: [JEBI_NFT_ADDRESS, 0n, mint] });
    expect(decodeAccountCalls(one)).toEqual([{ target: JEBI_NFT_ADDRESS, value: 0n, data: mint }]);
    const two = encodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, functionName: 'executeBatch', args: [[{ target: JEBI_NFT_ADDRESS, value: 0n, data: mint }, { target: JEBI_NFT_ADDRESS, value: 1n, data: '0x' }]] });
    expect(decodeAccountCalls(two)).toHaveLength(2);
    expect(decodeAccountCalls(mint)).toBeNull();
  });
});
