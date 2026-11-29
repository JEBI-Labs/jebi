/**
 * Paymaster and bundler unit tests that are not audit regressions (those are in
 * test/regression/paymaster.regression.test.ts): receipts, hashes, the client capability.
 */
import { describe, it, expect } from 'vitest';
import { recoverMessageAddress, slice, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ENTRY_POINT_V08, verifyingPaymasterHash, decodeExecuteStrict, isSimple7702Delegation, delegationDesignator, SIMPLE_7702_ACCOUNT } from '@jebi/core';
import { handleBundlerRpc, hasJebiSponsorship, type BundlerDeps } from '../src/lib/bundler';
import { handlePaymasterRpc, type PaymasterService } from '../src/lib/erc7677';
import { parseContext } from '../src/lib/userop';
import { paymasterServiceFor, sendCallsRequest, supportsPaymasterService } from '../src/app/_lib/batch';
import { CONTEXT, NOW, exec, goodOp, mintData, policyDeps, DELEGATED } from './regression/fixtures';

const signer = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const PM = '0x3bbd9429295340fE252F9ceAD9aAFa4763da144a' as const;
const SENDER = '0x47e1b767a90a8f1a52a17f2bfdff1468f266dc86' as const;

const bdeps = (over: Partial<BundlerDeps> = {}): BundlerDeps => ({
  policy: policyDeps({ [SENDER]: DELEGATED }), paymaster: PM, paymasterSigner: signer.address, sponsorableCalls: new Set(),
  userOpHash: async () => `0x${'11'.repeat(32)}`, findSigned: async () => null, claim: async () => false,
  simulate: async () => {}, send: async () => `0x${'22'.repeat(32)}`, markSubmitted: async () => {}, markFailed: async () => {},
  find: async () => ({ txHash: `0x${'22'.repeat(32)}` }), receipt: async () => null, ...over,
});

describe('paymaster helpers', () => {
  it('signs over exactly VerifyingPaymaster.getHash and the bundler recognises its own signature only', async () => {
    const svc: PaymasterService = {
      address: PM, deps: policyDeps({ [SENDER]: DELEGATED }), sign: (h) => signer.signMessage({ message: { raw: h } }),
      reserve: async () => ({ ok: true }), deposit: async () => 10n ** 18n,
    };
    const op = goodOp(SENDER);
    const res = await handlePaymasterRpc('pm_getPaymasterData', [op, ENTRY_POINT_V08, 91342, CONTEXT], svc) as { paymasterData: Hex };
    const validUntil = Number(BigInt(slice(res.paymasterData, 0, 32)));
    const hash = verifyingPaymasterHash(op, PM, 91342, validUntil, 0);
    expect(await recoverMessageAddress({ message: { raw: hash }, signature: slice(res.paymasterData, 64) })).toBe(signer.address);
    const sponsored = { ...op, paymaster: PM, paymasterData: res.paymasterData };
    expect(await hasJebiSponsorship(sponsored, { paymaster: PM, paymasterSigner: signer.address }, Number(NOW))).toBe(true);
    expect(await hasJebiSponsorship(sponsored, { paymaster: PM, paymasterSigner: signer.address }, validUntil + 1)).toBe(false); // expired
    expect(await hasJebiSponsorship({ ...sponsored, callGasLimit: '0x1' }, { paymaster: PM, paymasterSigner: signer.address }, Number(NOW))).toBe(false);
    await expect(handlePaymasterRpc('pm_sponsorUserOperation', [], svc)).rejects.toMatchObject({ code: -32601 });
    await expect(handlePaymasterRpc('pm_getPaymasterData', [op, ENTRY_POINT_V08, 91342], svc)).rejects.toMatchObject({ code: -32602 });
  });
  it('strict execute decoding, delegation designator and ERC-7677 context', () => {
    expect(decodeExecuteStrict(exec(SENDER, 0n, mintData(SENDER)))).toMatchObject({ value: 0n });
    expect(decodeExecuteStrict('0x')).toBeNull();
    expect(delegationDesignator(SIMPLE_7702_ACCOUNT)).toBe(`0xef0100${SIMPLE_7702_ACCOUNT.slice(2).toLowerCase()}`);
    expect(isSimple7702Delegation(DELEGATED.toUpperCase().replace('0XEF', '0xef') as Hex)).toBe(true);
    expect(isSimple7702Delegation('0x')).toBe(false);
    expect(parseContext({ card: 'mint0001', stage: 0 })).toEqual({ shortId: 'mint0001', stage: 0 });
    expect(parseContext({ shortId: 'mint0001', stage: '1' })).toEqual({ shortId: 'mint0001', stage: 1 });
    expect(parseContext({ card: '../x', stage: 0 })).toBeNull();
    expect(parseContext(null)).toBeNull();
  });
});

describe('restricted private bundler', () => {
  it('answers chain id and entry points', async () => {
    expect(await handleBundlerRpc('eth_chainId', [], bdeps())).toBe('0x164ce');
    expect(await handleBundlerRpc('eth_supportedEntryPoints', [], bdeps())).toEqual([ENTRY_POINT_V08]);
  });
  it('eth_getUserOperationReceipt decodes the UserOperationEvent', async () => {
    const hash = `0x${'ab'.repeat(32)}` as Hex;
    const pad = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}` as Hex;
    const data = `0x${[0n, 1n, 123n, 456n].map((v) => v.toString(16).padStart(64, '0')).join('')}` as Hex;
    const d = bdeps({ receipt: async () => ({ status: 'success', logs: [{ address: ENTRY_POINT_V08, topics: ['0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f', hash, pad(SENDER), pad(PM)], data }] }) });
    expect(await handleBundlerRpc('eth_getUserOperationReceipt', [hash], d)).toMatchObject({ userOpHash: hash, success: true, actualGasCost: '0x7b', sender: SENDER.toLowerCase(), paymaster: PM.toLowerCase() });
    expect(await handleBundlerRpc('eth_getUserOperationReceipt', [hash], bdeps({ find: async () => null }))).toBeNull();
    await expect(handleBundlerRpc('eth_sendRawTransaction', [], d)).rejects.toMatchObject({ code: -32601 });
  });
});

describe('EIP-5792 paymasterService capability (client)', () => {
  it('passes the service only with the flag set and a wallet that advertises it for GIWA', () => {
    const caps = { '0x164ce': { paymasterService: { supported: true }, atomic: { status: 'supported' } } };
    expect(supportsPaymasterService(caps, 91342)).toBe(true);
    expect(supportsPaymasterService({ '0x164ce': { atomic: { status: 'supported' } } }, 91342)).toBe(false);
    expect(supportsPaymasterService({ '0x1': { paymasterService: { supported: true } } }, 91342)).toBe(false);
    expect(paymasterServiceFor(caps, 91342, undefined)).toBeUndefined();
    expect(paymasterServiceFor(caps, 91342, 'https://j.test/api/paymaster')).toBe('https://j.test/api/paymaster');
    expect(paymasterServiceFor({}, 91342, 'https://j.test/api/paymaster')).toBeUndefined();
    expect(sendCallsRequest('0xabc', 91342, [])).not.toHaveProperty('capabilities');
    expect(sendCallsRequest('0xabc', 91342, [], 'https://j.test/api/paymaster')).toMatchObject({ capabilities: { paymasterService: { url: 'https://j.test/api/paymaster' } } });
  });
});
