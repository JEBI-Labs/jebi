/**
 * EntryPoint v0.9 sponsorship: which operations JEBI signs, the limits, the bundler client and how an
 * outcome is read. The run against real contracts is test/regression/e2e/paymaster-v09-fork.e2e.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { concat, encodeAbiParameters, numberToHex, pad, slice, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  ENTRY_POINT_V08, ENTRY_POINT_V09, GIWA_ACCOUNT_IMPLEMENTATION, GIWA_ACCOUNT_PROXY_CODE, JEBI_NFT_ADDRESS,
  PAYMASTER_SIGNATURE_MAGIC, SIMPLE_ACCOUNT_ABI, blockRegistry, blockSelector, giwaAccountAddress, giwaAccountFactoryArgs, passkeyOwner, userOpHashV09,
  type RpcUserOperation,
} from '@jebi/core';
import { encodeFunctionData } from 'viem';
import { BundlerRefused, BundlerUnknown, createBundlerClient } from '../src/lib/bundler-client';
import { handleBundlerV09Rpc, USER_OP_EVENT, type BundlerV09Deps, type ChainReceipt, type OpRow } from '../src/lib/bundler-v09';
import { DEFAULT_PAYMASTER_V09_LIMITS, featureFlags, loadConfig } from '../src/lib/config';
import { handlePaymasterRpc, type PaymasterReservation, type PaymasterReserve } from '../src/lib/erc7677';
import { ipBucket } from '../src/lib/http';
import { decidePrior } from '../src/lib/reserve-v09';
import { checkUserOp, type UserOpPolicyDeps } from '../src/lib/userop';
import { USEROP_CAPS_V09, V09_PROFILE } from '../src/lib/userop-v09';
import { BASE_FEE, CONTEXT, NOW, exec, goodOp, mintCard, mintData, policyDeps } from './regression/fixtures';

const signer = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const PM = '0x00000000000000000000000000000000abcd0909' as const;
const KEY = passkeyOwner(`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`);
const SENDER = giwaAccountAddress([KEY], 0n);
const IMPL = pad(GIWA_ACCOUNT_IMPLEMENTATION);
const SIG: Hex = `0x${'ab'.repeat(400)}`;

/** An existing passkey account's operation, and one that creates the account. */
const op = (over: Partial<RpcUserOperation> = {}): RpcUserOperation => goodOp(SENDER, { paymasterVerificationGasLimit: numberToHex(50_000n), signature: SIG, ...over });
const newOp = (over: Partial<RpcUserOperation> = {}) => op({ ...giwaAccountFactoryArgs([KEY], 0n), verificationGasLimit: numberToHex(400_000n), ...over });

const deps = (over: Partial<UserOpPolicyDeps> = {}, deployed = false): UserOpPolicyDeps => policyDeps({ [SENDER.toLowerCase()]: deployed ? GIWA_ACCOUNT_PROXY_CODE : undefined }, {
  getImplementationSlot: async () => (deployed ? IMPL : pad('0x0')), getNonce: async () => 0n, ...over,
});
const check = (o: RpcUserOperation, d: UserOpPolicyDeps, entryPoint: string = ENTRY_POINT_V09, ctx: unknown = CONTEXT) => checkUserOp(o, entryPoint, 91342, ctx, d, { profile: V09_PROFILE });
const reason = async (o: RpcUserOperation, d: UserOpPolicyDeps, ep?: string, ctx?: unknown) => { const v = await check(o, d, ep, ctx); return v.ok ? 'ACCEPTED' : v.reason; };

describe('v0.9 policy: accepted', () => {
  it('a deployed GIWASmartAccount and a new one, each minting to itself', async () => {
    expect(await check(op(), deps({}, true))).toMatchObject({ ok: true, call: { to: JEBI_NFT_ADDRESS, value: '0' } });
    expect(await check(newOp(), deps())).toMatchObject({ ok: true });
  });
  it('a passkey plus one backup address, any salt, and a keyed nonce', async () => {
    const owners = [KEY, pad(signer.address)];
    const sender = giwaAccountAddress(owners, 9n);
    const nonce = numberToHex((5n << 64n) + 0n);
    const o = goodOp(sender, { ...giwaAccountFactoryArgs(owners, 9n), nonce, paymasterVerificationGasLimit: '0xc350' });
    const getNonce = vi.fn(async (_s: Hex, key: bigint) => key << 64n);
    expect((await check(o, deps({ getNonce }))).ok).toBe(true);
    expect(getNonce).toHaveBeenCalledWith(sender, 5n);
  });
});

describe('v0.9 policy: refused', () => {
  it('the account: other code, an upgraded account, a delegated EOA, a wrong or missing factory', async () => {
    const live = (code: Hex | undefined, slot: Hex = IMPL) => deps({ getCode: async () => code, getImplementationSlot: async () => slot });
    for (const d of [live('0x6000'), live(concat([GIWA_ACCOUNT_PROXY_CODE, '0x00'])), live(GIWA_ACCOUNT_PROXY_CODE, pad('0x1234')), live(`0xef0100${GIWA_ACCOUNT_IMPLEMENTATION.slice(2)}`)]) {
      expect(await reason(op(), d)).toMatch(/must be a GIWASmartAccount/);
    }
    expect(await reason(op(), deps())).toMatch(/does not exist yet/);
    expect(await reason(newOp(), deps({}, true))).toMatch(/exists already/);
    expect(await reason(newOp({ factory: PM }), deps())).toMatch(/factory must be GIWASmartAccountFactory/);
    expect(await reason(newOp({ factory: '0x7702' as Hex }), deps())).toMatch(/factory must be/);
    expect(await reason(op({ factoryData: '0x1234' }), deps({}, true))).toMatch(/factoryData without factory/);
    expect(await reason(op({ eip7702Auth: {} }), deps({}, true))).toMatch(/EIP-7702/);
  });
  it('account creation: other owners, another salt, extra bytes, too many or uncontrolled owners', async () => {
    expect(await reason(newOp({ factoryData: giwaAccountFactoryArgs([passkeyOwner(KEY.slice(0, 66) as Hex, `0x${'33'.repeat(32)}`)], 0n).factoryData }), deps())).toMatch(/not the account/);
    expect(await reason(newOp({ factoryData: giwaAccountFactoryArgs([KEY], 1n).factoryData }), deps())).toMatch(/not the account/);
    expect(await reason(newOp({ factoryData: concat([giwaAccountFactoryArgs([KEY], 0n).factoryData, '0x00']) }), deps())).toMatch(/exactly createAccount/);
    const make = (owners: Hex[]) => goodOp(giwaAccountAddress(owners, 0n), giwaAccountFactoryArgs(owners, 0n));
    expect(await reason(make([KEY, pad('0x01'), pad('0x02')]), deps())).toMatch(/1 to 2 owners/);
    expect(await reason(make([]), deps())).toMatch(/1 to 2 owners/);
    expect(await reason(make([pad('0x0')]), deps())).toMatch(/an owner is/);
  });
  it('a stale or future nonce, and any chain read that fails', async () => {
    expect(await reason(op(), deps({ getNonce: async () => 1n }, true))).toMatch(/current nonce \(0x1\)/);
    expect(await reason(op({ nonce: '0x1' }), deps({}, true))).toMatch(/current nonce \(0x0\)/);
    const down = async () => { throw new Error('rpc'); };
    for (const d of [deps({ getCode: down }, true), deps({ getImplementationSlot: down }, true), deps({ getNonce: down }, true), deps({ getNonce: undefined }, true), deps({ getImplementationSlot: undefined }, true)]) {
      expect(await reason(op(), d)).toMatch(/could not read the sender account/);
    }
    expect(await reason(op(), deps({ baseFee: down }, true))).toMatch(/could not read the gas price/);
  });
  it('the call: another beneficiary, target, value, a batch, extra bytes, another card or stage', async () => {
    const d = deps({}, true);
    for (const callData of [exec(JEBI_NFT_ADDRESS, 0n, mintData(PM)), exec(PM, 0n, mintData(SENDER)), exec(JEBI_NFT_ADDRESS, 1n, mintData(SENDER)), exec(JEBI_NFT_ADDRESS, 0n, concat([mintData(SENDER), '0x00']))]) {
      expect(await reason(op({ callData }), d)).toMatch(/not the sponsorable call/);
    }
    const batch = encodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, functionName: 'executeBatch', args: [[{ target: JEBI_NFT_ADDRESS, value: 0n, data: mintData(SENDER) }]] });
    for (const callData of [batch, concat([op().callData, '0x00']), '0x' as Hex, mintData(SENDER)]) expect(await reason(op({ callData }), d)).toMatch(/callData must be exactly GIWASmartAccount.execute/);
    expect(await reason(op(), d, undefined, { card: 'tip00001', stage: 0 })).toMatch(/not sponsorable/);
    expect(await reason(op(), d, undefined, { card: mintCard.shortId, stage: 1 })).toMatch(/not sponsorable/);
    expect(await reason(op(), d, undefined, { card: 'missing1', stage: 0 })).toMatch(/unknown card/);
  });
  it('gas, fees and DOJANG, with the same rules as v0.8', async () => {
    const d = deps({}, true);
    for (const k of ['callGasLimit', 'verificationGasLimit', 'preVerificationGas', 'paymasterVerificationGasLimit', 'paymasterPostOpGasLimit'] as const) {
      expect(await reason(op({ [k]: numberToHex(USEROP_CAPS_V09[k] + 1n) }), d)).toMatch(new RegExp(`${k} above the sponsorship cap`));
    }
    expect(await reason(op({ maxFeePerGas: numberToHex(BASE_FEE), maxPriorityFeePerGas: '0x1' }), d)).toMatch(/below the current basefee/);
    expect(await reason(op({ maxFeePerGas: '0x3b9aca00' }), d)).toMatch(/maxFeePerGas above/);
    const dojang = { ...deps({ dojang: async () => ({ verified: false, source: null }) }, true) };
    expect(await reason(op(), { ...dojang, limits: { ...dojang.limits, requireDojang: true } })).toMatch(/DOJANG/);
  });
  it('each paymaster serves its own EntryPoint only', async () => {
    expect(await reason(op(), deps({}, true), ENTRY_POINT_V08)).toMatch(/unsupported entryPoint/);
    const v08 = await checkUserOp(op(), ENTRY_POINT_V08, 91342, CONTEXT, deps({}, true));
    expect(v08).toMatchObject({ ok: false, reason: expect.stringMatching(/delegated to Simple7702Account/) });
    expect(await checkUserOp(newOp(), ENTRY_POINT_V08, 91342, CONTEXT, deps())).toMatchObject({ ok: false, reason: expect.stringMatching(/account deployment/) });
  });
});

/** Signs `o` the way POST /api/paymaster/v09 does. */
async function sponsor(o: RpcUserOperation, d: UserOpPolicyDeps, reserve: (r: PaymasterReservation) => Promise<PaymasterReserve> = async () => ({ ok: true })) {
  const f = await handlePaymasterRpc('pm_getPaymasterData', [o, ENTRY_POINT_V09, '0x164ce', CONTEXT], {
    address: PM, deps: d, profile: V09_PROFILE, reserve, deposit: async () => 10n ** 18n, sign: (h) => signer.signMessage({ message: { raw: h } }),
  }) as Partial<RpcUserOperation>;
  return { ...o, ...f };
}

describe('v0.9 paymaster service', () => {
  it('quotes and signs its own gas, and reserves the end time, the worst-case cost and account creation first', async () => {
    const reserve = vi.fn(async (): Promise<PaymasterReserve> => ({ ok: true }));
    const { paymasterVerificationGasLimit: _drop, ...bare } = newOp();
    const o = await sponsor(bare as RpcUserOperation, deps(), reserve);
    expect(o.paymasterVerificationGasLimit).toBe(numberToHex(50_000n));
    expect(reserve).toHaveBeenCalledWith(expect.objectContaining({
      sender: SENDER, createsAccount: true, validUntil: Number(NOW) + 120, maxCostWei: (160_000n + 400_000n + 80_000n + 50_000n) * 2_000_000n,
    }));
    expect((o.paymasterData!.length - 2) / 2).toBe(129); // validity (64) + signature (65), no v0.9 suffix
    for (const why of ['budget', 'newAccounts', 'pending', 'ip', 'global', 'account'] as const) {
      await expect(sponsor(newOp(), deps(), async () => ({ ok: false, reason: why }))).rejects.toThrow(/^not sponsored: /);
    }
  });
});

const TX: Hex = `0x${'77'.repeat(32)}`;
const word = (a: string) => pad(a.toLowerCase() as Hex);
const eventLog = (hash: Hex, success: boolean, address: string = ENTRY_POINT_V09) => ({
  address, topics: [USER_OP_EVENT, hash, word(SENDER), word(PM)] as Hex[],
  data: encodeAbiParameters([{ type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }], [0n, success, 123n, 456n]),
});
const notFound = () => Object.assign(new Error('not found'), { name: 'BlockNotFoundError' });

function world(over: { send?: () => Promise<void>; request?: (m: string) => Promise<unknown>; status?: string; now?: bigint; nonce?: bigint } = {}) {
  const row: OpRow = { id: '1', account: SENDER.toLowerCase(), nonce: '0x0', shortId: mintCard.shortId, stage: 0, status: over.status ?? 'signed', createdAt: new Date(Number(NOW) * 1000), validUntil: new Date((Number(NOW) + 120) * 1000) };
  let hash: Hex | null = over.status ? `0x${'99'.repeat(32)}` : null;
  const state = { now: over.now ?? NOW, nonce: over.nonce ?? 0n, logs: [] as Hex[], receipt: null as ChainReceipt | null, sealed: true, rpcDown: false };
  const ranges: [bigint, bigint][] = [];
  const bundler = { send: vi.fn(over.send ?? (async () => {})), request: vi.fn(over.request ?? (async () => '0x186a0')) };
  const d: BundlerV09Deps = {
    policy: deps({ getNonce: async () => state.nonce }, true), paymaster: PM, paymasterSigner: signer.address, bundler,
    sponsorableCalls: new Set([`${JEBI_NFT_ADDRESS.toLowerCase()}:${blockSelector(blockRegistry.get('jebi.nft.mint')!)}`]),
    findSigned: async () => row,
    claim: async (_r, h) => { if (row.status !== 'signed') return false; row.status = 'sending'; hash = h; return true; },
    mark: async (_id, s) => { row.status = s; },
    findByHash: async (h) => (h === hash ? row : null),
    chain: {
      latestBlock: async () => { if (state.rpcDown) throw new Error('rpc'); return { number: 5_000_000n + (state.now - NOW), timestamp: state.now }; },
      findEvent: async (_h, a, b) => { ranges.push([a, b]); return state.logs; },
      getTransactionReceipt: async () => state.receipt!,
      getBlock: async () => { if (!state.sealed) throw notFound(); return {}; },
    },
  };
  return { d, row, state, bundler, ranges, hash: () => hash!, include: (h: Hex, success: boolean, address?: string) => { state.logs = [TX]; state.receipt = { transactionHash: TX, blockHash: `0x${'55'.repeat(32)}`, blockNumber: 5_000_001n, status: 'success', logs: [eventLog(h, success, address)] }; } };
}
const status = (w: ReturnType<typeof world>, h = w.hash()) => handleBundlerV09Rpc('jebi_getUserOperationStatus', [h], w.d);

describe('v0.9 submission', () => {
  it('forwards a JEBI-signed operation once, with the known fields only', async () => {
    const w = world();
    const o = await sponsor(op(), w.d.policy);
    const h = await handleBundlerV09Rpc('eth_sendUserOperation', [{ ...o, extra: 'x', eip7702Auth: undefined }, ENTRY_POINT_V09], w.d);
    expect(h).toBe(userOpHashV09(o, 91342));
    expect(w.row.status).toBe('submitted');
    const [[wire, ep]] = w.bundler.send.mock.calls as unknown as [[Record<string, string>, string]];
    expect(ep).toBe(ENTRY_POINT_V09);
    expect(wire).not.toHaveProperty('extra');
    expect(wire).toMatchObject({ sender: SENDER, paymasterData: o.paymasterData, signature: SIG });
    await expect(handleBundlerV09Rpc('eth_sendUserOperation', [o, ENTRY_POINT_V09], w.d)).rejects.toThrow(/already sent/);
    expect(w.bundler.send).toHaveBeenCalledTimes(1);
  });
  it('never forwards what JEBI did not sign, or would not sign now', async () => {
    const w = world();
    const o = await sponsor(op(), w.d.policy);
    const tail = concat([o.paymasterData!, '0x0041', PAYMASTER_SIGNATURE_MAGIC]);
    const forged = concat([slice(o.paymasterData!, 0, 64), `0x${'11'.repeat(64)}1b`]);
    for (const bad of [op(), { ...o, callGasLimit: '0x1' as Hex }, { ...o, nonce: '0x1' as Hex }, { ...o, paymaster: SENDER }, { ...o, paymasterData: tail }, { ...o, paymasterData: forged }]) {
      await expect(handleBundlerV09Rpc('eth_sendUserOperation', [bad, ENTRY_POINT_V09], w.d)).rejects.toMatchObject({ code: -32602 });
    }
    for (const signature of ['0x', undefined, `0x${'ab'.repeat(3000)}`, 'zz']) await expect(handleBundlerV09Rpc('eth_sendUserOperation', [{ ...o, signature }, ENTRY_POINT_V09], w.d)).rejects.toMatchObject({ code: -32602 });
    await expect(handleBundlerV09Rpc('eth_sendUserOperation', [o, ENTRY_POINT_V08], w.d)).rejects.toThrow(/unsupported entryPoint/);
    // Signed, then the account upgraded itself before sending.
    w.d.policy = { ...w.d.policy, getImplementationSlot: async () => pad('0x1234') };
    await expect(handleBundlerV09Rpc('eth_sendUserOperation', [o, ENTRY_POINT_V09], w.d)).rejects.toThrow(/must be a GIWASmartAccount/);
    // Or the signature ran out.
    const late = { ...w.d, policy: { ...deps({}, true), now: () => NOW + 121n } };
    await expect(handleBundlerV09Rpc('eth_sendUserOperation', [o, ENTRY_POINT_V09], late)).rejects.toThrow(/live JEBI paymaster signature/);
    expect(w.bundler.send).not.toHaveBeenCalled();
    expect(w.row.status).toBe('signed');
  });
  it('a clear refusal is an error; a lost answer is not: the hash comes back, nothing is resent, the state stays open', async () => {
    const no = world({ send: async () => { throw new BundlerRefused(-32500, 'AA24 signature error'); } });
    const o = await sponsor(op(), no.d.policy);
    await expect(handleBundlerV09Rpc('eth_sendUserOperation', [o, ENTRY_POINT_V09], no.d)).rejects.toMatchObject({ code: -32500, message: expect.stringMatching(/refused the operation: AA24/) });
    expect(await status(no)).toEqual({ state: 'refused' });

    const lost = world({ send: async () => { throw new BundlerUnknown('timeout'); } });
    const h = await handleBundlerV09Rpc('eth_sendUserOperation', [o, ENTRY_POINT_V09], lost.d);
    expect(h).toBe(userOpHashV09(o, 91342));
    expect(lost.row.status).toBe('sending');
    expect(await status(lost)).toEqual({ state: 'pending' });
    await expect(handleBundlerV09Rpc('eth_sendUserOperation', [o, ENTRY_POINT_V09], lost.d)).rejects.toThrow(/already sent/);
    expect(lost.bundler.send).toHaveBeenCalledTimes(1);
  });
  it('gas: refuses to estimate anything but a sponsorable call, and estimates above the caps', async () => {
    const good = { preVerificationGas: '0x2710', verificationGasLimit: '0x55000', callGasLimit: '0x11000', paymasterVerificationGasLimit: null };
    const w = world({ request: async () => good });
    expect(await handleBundlerV09Rpc('eth_estimateUserOperationGas', [op(), ENTRY_POINT_V09], w.d)).toEqual({ preVerificationGas: numberToHex(45_000n), verificationGasLimit: '0x55000', callGasLimit: '0x11000' });
    for (const bad of [op({ callData: exec(PM, 0n, mintData(SENDER)) }), op({ callData: exec(JEBI_NFT_ADDRESS, 1n, mintData(SENDER)) }), op({ paymaster: SENDER }), newOp()]) {
      await expect(handleBundlerV09Rpc('eth_estimateUserOperationGas', [bad, ENTRY_POINT_V09], w.d)).rejects.toMatchObject({ code: -32602 });
    }
    expect(w.bundler.request).toHaveBeenCalledTimes(1);
    const high = world({ request: async () => ({ ...good, verificationGasLimit: numberToHex(800_001n) }) });
    await expect(handleBundlerV09Rpc('eth_estimateUserOperationGas', [op(), ENTRY_POINT_V09], high.d)).rejects.toThrow(/above the sponsorship cap/);
  });
  it('gas price: fees the policy accepts; an unreadable or high tip is refused', async () => {
    const w = world();
    const f = await handleBundlerV09Rpc('jebi_getUserOperationGasPrice', [], w.d) as { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex };
    expect(f).toEqual({ maxFeePerGas: numberToHex(BASE_FEE * 2n + 100_000n), maxPriorityFeePerGas: '0x186a0' });
    expect((await check(op(f), deps({}, true))).ok).toBe(true);
    await expect(handleBundlerV09Rpc('jebi_getUserOperationGasPrice', [], world({ request: async () => '0x3b9aca00' }).d)).rejects.toThrow(/priority fee/);
    await expect(handleBundlerV09Rpc('jebi_getUserOperationGasPrice', [], world({ request: async () => null }).d)).rejects.toMatchObject({ code: -32603 });
    await expect(handleBundlerV09Rpc('eth_sendRawTransaction', [], w.d)).rejects.toMatchObject({ code: -32601 });
  });
});

describe('v0.9 outcome: only the EntryPoint\'s event in a sealed block counts', () => {
  const H: Hex = `0x${'99'.repeat(32)}`;
  const receipt = (w: ReturnType<typeof world>) => handleBundlerV09Rpc('eth_getUserOperationReceipt', [H], w.d);
  it('success and revert come from the event, not from the transaction or the bundler', async () => {
    const ok = world({ status: 'submitted', now: NOW + 5n });
    ok.include(H, true);
    expect(await status(ok, H)).toEqual({ state: 'sealed', success: true, transactionHash: TX, blockNumber: numberToHex(5_000_001n), actualGasCost: '0x7b', actualGasUsed: '0x1c8' });
    expect(await receipt(ok)).toMatchObject({ userOpHash: H, entryPoint: ENTRY_POINT_V09, sender: SENDER.toLowerCase(), success: true, receipt: { transactionHash: TX } });
    expect(ok.row.status).toBe('mined');
    const bad = world({ status: 'submitted', now: NOW + 5n });
    bad.include(H, false); // the bundle transaction itself succeeded
    expect(await status(bad, H)).toMatchObject({ state: 'sealed', success: false });
    expect(bad.row.status).toBe('reverted');
    expect(ok.bundler.request).not.toHaveBeenCalled();
  });
  it('a preconfirmed receipt is not a result; an event of another contract is ignored', async () => {
    const w = world({ status: 'submitted', now: NOW + 5n });
    w.include(H, true);
    w.state.sealed = false;
    expect(await status(w, H)).toEqual({ state: 'preconfirmed' });
    expect(await receipt(w)).toBeNull();
    expect(w.row.status).toBe('submitted');
    w.state.sealed = true;
    w.include(H, true, ENTRY_POINT_V08);
    expect(await status(w, H)).toEqual({ state: 'pending' });
  });
  it('nothing on chain: pending while it can still run; expired only when it no longer can and the nonce is unused', async () => {
    const w = world({ status: 'sending', now: NOW + 100n });
    expect(await status(w, H)).toEqual({ state: 'pending' });
    w.state.now = NOW + 180n; // past validUntil, inside the grace time
    expect(await status(w, H)).toEqual({ state: 'pending' });
    w.state.now = NOW + 181n;
    w.state.nonce = 1n; // the nonce was used, the event was not found: the chain does not say by whom
    expect(await status(w, H)).toEqual({ state: 'unknown' });
    w.state.rpcDown = true;
    expect(await status(w, H)).toEqual({ state: 'pending' });
    w.state.rpcDown = false; w.state.nonce = 0n;
    expect(await status(w, H)).toEqual({ state: 'expired' });
    expect(w.row.status).toBe('expired');
    expect(await receipt(w)).toBeNull();
    // The search covers every block the operation could be in, within the RPC's 9000-block limit.
    for (const [a, b] of w.ranges) { expect(a).toBeLessThanOrEqual(5_000_000n); expect(b - a).toBeLessThan(9000n); }
    expect(w.ranges.at(-1)![1]).toBeGreaterThanOrEqual(5_000_120n);
  });
  it('an unknown hash, and a refused operation that ran anyway', async () => {
    const w = world({ status: 'failed', now: NOW + 5n });
    expect(await status(w, `0x${'12'.repeat(32)}`)).toEqual({ state: 'unknown' });
    expect(await status(w, H)).toEqual({ state: 'refused' });
    w.include(H, true); // somebody else sent it: the chain wins
    expect(await status(w, H)).toMatchObject({ state: 'sealed', success: true });
    await expect(status(w, '0x12')).rejects.toMatchObject({ code: -32602 });
  });
});

describe('bundler client: "no" and "no answer" are different', () => {
  const answer = (body: unknown, code = 200) => (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: code })) as unknown as typeof fetch;
  const send = (f: typeof fetch) => createBundlerClient('https://bundler.test', 50, f).send({}, ENTRY_POINT_V09);
  const err = (code: number, message = 'x') => ({ jsonrpc: '2.0', id: 1, error: { code, message } });
  it('accepted, also when the bundler already holds it', async () => {
    await send(answer({ result: TX }));
    await send(answer(err(-32602, 'already known')));
  });
  it('refused', async () => {
    for (const f of [answer(err(-32500, 'AA24')), answer(err(-32507)), answer(err(-32521)), answer(err(-32602, 'bad params')), answer(err(-32500), 503), answer('slow down', 429), answer(err(-32005), 429)]) {
      await expect(send(f)).rejects.toBeInstanceOf(BundlerRefused);
    }
    await expect(send(answer(err(-32500, 'reverted: already known thing')))).rejects.toBeInstanceOf(BundlerRefused);
  });
  it('unknown: timeout, dropped connection, gateway errors, internal errors, unusable answers', async () => {
    const hang = ((_u: string, i: RequestInit) => new Promise((_r, rej) => { i.signal!.addEventListener('abort', () => rej(new Error('aborted'))); })) as unknown as typeof fetch;
    const drop = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    for (const f of [hang, drop, answer('<html>', 502), answer(err(-32602), 502), answer(err(-32603)), answer(err(-32000)), answer('', 408), answer('not json'), answer({}), answer({ result: null }), answer({ result: '0x12' }), answer(`"${'x'.repeat(70_000)}"`)]) {
      await expect(send(f)).rejects.toBeInstanceOf(BundlerUnknown);
    }
  });
  it('sends exactly one request, without following redirects', async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response('', { status: 502 }));
    await expect(send(f as unknown as typeof fetch)).rejects.toBeInstanceOf(BundlerUnknown);
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][1].redirect).toBe('error');
  });
});

describe('v0.9 limits and configuration', () => {
  it('an earlier attempt for the same nonce', () => {
    const now = new Date(1_800_000_000_000);
    const at = (s: number) => new Date(now.getTime() + s * 1000);
    const prior = (s: string, end: number, over = {}) => ({ status: s, shortId: 'a', stage: 0, validUntil: at(end), createdAt: at(-60), ...over });
    const row = { shortId: 'a', stage: 0 };
    expect(decidePrior(null, row, now)).toBe('new');
    expect(decidePrior(prior('signed', -300), row, now)).toBe('reuse');
    expect(decidePrior(prior('signed', 60, { stage: 1 }), row, now)).toBe('new');
    expect(decidePrior(prior('signed', 60, { createdAt: at(-90_000) }), row, now)).toBe('new'); // outside the 24 h it was counted in
    for (const s of ['sending', 'submitted']) {
      expect(decidePrior(prior(s, 10), row, now)).toBe('pending');
      expect(decidePrior(prior(s, -60), row, now)).toBe('pending');
      expect(decidePrior(prior(s, -61), row, now)).toBe('new');
    }
    for (const s of ['failed', 'expired', 'reverted', 'mined']) expect(decidePrior(prior(s, 10), row, now)).toBe('new');
  });
  it('one daily counter per IPv4 address or IPv6 /64', () => {
    expect(ipBucket('1.2.3.4')).toBe('1.2.3.4');
    expect(ipBucket('::ffff:1.2.3.4')).toBe('1.2.3.4');
    const a = ipBucket('2001:db8:1:2:aaaa:bbbb:cccc:dddd');
    expect(ipBucket('2001:0DB8:0001:0002::1')).toBe(a);
    expect(ipBucket('2001:db8:1:3::1')).not.toBe(a);
    expect(ipBucket('2001:db8::1')).toBe(ipBucket('2001:db8:0:0:5::'));
  });
  const env = { JEBI_PAYMASTER_V09: PM, JEBI_PAYMASTER_V09_SIGNER_KEY: `0x${'12'.repeat(32)}` };
  it('off by default; on with its own two variables; DOJANG not required unless turned on; the relayer and v0.8 still require it', () => {
    for (const e of [{}, { JEBI_PAYMASTER_V09: PM }, { JEBI_PAYMASTER_V09_SIGNER_KEY: env.JEBI_PAYMASTER_V09_SIGNER_KEY }]) {
      const c = loadConfig(e);
      expect(c.paymasterV09).toBeUndefined();
      expect(c.problems).toEqual([]);
      expect(featureFlags(c)).toMatchObject({ paymasterV09: false, bundlerV09: false });
    }
    const c = loadConfig({ ...env, JEBI_BUNDLER_V09_URL: 'https://sepolia-bundler.giwa.io' });
    expect(c.paymasterV09).toMatchObject({ address: PM, limits: { ...DEFAULT_PAYMASTER_V09_LIMITS, requireDojang: false } });
    expect(loadConfig({ ...env, JEBI_RELAYER_KEY: `0x${'34'.repeat(32)}`, JEBI_PAYMASTER_V09_REQUIRE_DOJANG: 'false' }).sponsor?.requireDojang).toBe(true);
    expect(featureFlags(c)).toMatchObject({ paymasterV09: true, bundlerV09: true, paymaster: false, bundler: false });
    expect(loadConfig({ ...env, JEBI_PAYMASTER_V09_REQUIRE_DOJANG: 'true' }).paymasterV09!.limits.requireDojang).toBe(true);
    expect(featureFlags(loadConfig({ JEBI_BUNDLER_V09_URL: 'https://sepolia-bundler.giwa.io' })).bundlerV09).toBe(false);
  });
  it('a bad value turns v0.9 off and nothing else, and never prints a key', () => {
    const v08 = { JEBI_PAYMASTER: '0x3bbd9429295340fE252F9ceAD9aAFa4763da144a', JEBI_PAYMASTER_SIGNER_KEY: `0x${'34'.repeat(32)}` };
    for (const bad of [
      { JEBI_PAYMASTER_V09: 'x' }, { JEBI_PAYMASTER_V09: v08.JEBI_PAYMASTER }, { JEBI_PAYMASTER_V09_SIGNER_KEY: 'nope' }, { JEBI_PAYMASTER_V09_TTL_SECONDS: '30' },
      { JEBI_PAYMASTER_V09_TTL_SECONDS: '601' }, { JEBI_PAYMASTER_V09_DAILY_GLOBAL: '-1' }, { JEBI_PAYMASTER_V09_DAILY_BUDGET_WEI: '1e15' }, { JEBI_PAYMASTER_V09_MAX_OP_COST_WEI: '10000000000000000000' },
    ]) {
      const c = loadConfig({ ...v08, ...env, ...bad });
      expect(c.paymasterV09, JSON.stringify(bad)).toBeUndefined();
      expect(c.paymaster).toBeDefined();
      expect(c.problems.map((p) => p.feature)).toContain('paymaster-v09');
      expect(JSON.stringify(c.problems)).not.toMatch(/1212|3434|nope/);
    }
    for (const u of ['http://sepolia-bundler.giwa.io', 'ftp://x', 'nope', 'http://localhost.evil.test']) {
      const c = loadConfig({ ...env, JEBI_BUNDLER_V09_URL: u });
      expect(c.bundlerV09Url).toBeUndefined();
      expect(c.problems.map((p) => p.feature)).toContain('bundler-v09');
    }
  });
});
