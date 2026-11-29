/**
 * REGRESSION — paymaster (lib/userop.ts, lib/erc7677.ts) and private bundler (lib/bundler.ts).
 * Converted from test/audit/paymaster-audit.test.ts and the EVM PoC evm/gas-drain.hardhat.cjs:
 * every test asserts the SAFE behaviour and keeps the audit id in its name.
 */
import { describe, it, expect } from 'vitest';
import { encodeFunctionData, parseAbi, concat, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  ENTRY_POINT_V08, JEBI_NFT_ADDRESS, SIMPLE_ACCOUNT_ABI, delegationDesignator, signPaymasterFields, packUserOp,
  type RpcUserOperation,
} from '@jebi/core';
import { checkUserOp, USEROP_CAPS, worstCaseCost } from '../../src/lib/userop';
import { handlePaymasterRpc, type PaymasterService, type PaymasterReserve } from '../../src/lib/erc7677';
import { handleBundlerRpc, HANDLE_OPS_OVERHEAD, type BundlerDeps, type SignedOpRow } from '../../src/lib/bundler';
import { DEFAULT_PAYMASTER_LIMITS } from '../../src/lib/config';
import { memoryReservations } from '../../src/lib/reservation';
import { BASE_FEE, CONTEXT, DELEGATED, NOW, exec, goodOp, hex, mintCard, mintData, policyDeps, tipCard } from './fixtures';

const signer = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const PM = '0x3bbd9429295340fE252F9ceAD9aAFa4763da144a' as const;
const USER = '0x47e1b767a90a8f1a52a17f2bfdff1468f266dc86' as const;
/** The 26-byte account of the Hardhat PoC: validates everything, spins in execute(). */
const EVIL_CODE = '0x60003560f81c60b614601657600060005260206000f35b601656' as Hex;
const ATTACKER = '0x00000000000000000000000000000000000a77ac' as const;
const V2 = '0x752ca93f6f5efc7b9465322d5d167a4aeb96094b' as Hex;
const tick = (ms = 1) => new Promise((r) => setTimeout(r, ms));
const DEPOSIT = 2_000_000_000_000_000n; // 0.002 ETH, as deployed

/** The PoC's "most expensive op the old policy let through" (old caps: 1M / 500k / 500k / 0.1 gwei). */
const greedy = (sender: Hex, over: Partial<RpcUserOperation> = {}) => goodOp(sender, {
  callGasLimit: hex(1_000_000n), verificationGasLimit: hex(500_000n), preVerificationGas: hex(500_000n),
  maxFeePerGas: hex(100_000_000n), maxPriorityFeePerGas: hex(100_000_000n), paymasterVerificationGasLimit: hex(150_000n), ...over,
});

/** The service with in-memory atomic reservations (same semantics as reserveSignedOp + reserveDaily). */
function world(opts: { perWalletDaily?: number; globalDaily?: number; code?: Record<string, Hex | undefined>; deposit?: bigint } = {}) {
  const code = opts.code ?? { [USER]: DELEGATED, [ATTACKER]: EVIL_CODE };
  const deps = policyDeps(code, {}, { perWalletDaily: opts.perWalletDaily ?? 2, globalDaily: opts.globalDaily ?? 50 });
  const mem = memoryReservations<{ account: string; at: number; nonce: string }>();
  const signedRows = new Map<string, SignedOpRow & { sender: string }>();
  const svc: PaymasterService = {
    address: PM, deps,
    sign: (hash) => signer.signMessage({ message: { raw: hash } }),
    deposit: async () => opts.deposit ?? DEPOSIT,
    reserve: async (row): Promise<PaymasterReserve> => {
      const key = `${row.sender.toLowerCase()}:${BigInt(row.nonce).toString(16)}`;
      if (signedRows.has(key)) return { ok: true };
      await tick();
      const r = await mem.reserve({ account: row.sender.toLowerCase(), at: Number(NOW) * 1000, nonce: key }, { perAccount: deps.limits.perWalletDaily, global: deps.limits.globalDaily }, new Date(Number(NOW) * 1000));
      if (!r.ok) return { ok: false, reason: r.reason };
      signedRows.set(key, { id: key, shortId: row.shortId, stage: row.stage, status: 'signed', sender: row.sender.toLowerCase() });
      return { ok: true };
    },
  };
  return { svc, deps, mem, signedRows, code };
}
const pmData = (w: ReturnType<typeof world>, o: RpcUserOperation, ctx: unknown = CONTEXT) =>
  handlePaymasterRpc('pm_getPaymasterData', [o, ENTRY_POINT_V08, '0x164ce', ctx], w.svc) as Promise<{ paymaster: Hex; paymasterData: Hex }>;

describe('REGRESSION paymaster policy (web audit P-1…P-5, contracts audit PM-01…03)', () => {
  it('signs a correctly delegated Simple7702Account sender running the card’s sponsorable mint', async () => {
    const w = world();
    const res = await pmData(w, goodOp(USER));
    expect(res.paymaster).toBe(PM);
    expect(res.paymasterData.length).toBe(2 + 128 + 130);
    expect(w.signedRows.size).toBe(1);
  });

  it('P-1: a sender whose code is not exactly 0xef0100‖Simple7702Account is refused (attacker code, plain EOA, other delegate, unreadable)', async () => {
    const other = '0x0000000000000000000000000000000000000b0b' as Hex;
    const w = world({ code: { [ATTACKER]: EVIL_CODE, [USER]: undefined, [other]: delegationDesignator('0x1234567890123456789012345678901234567890') } });
    for (const s of [ATTACKER, USER, other]) {
      await expect(pmData(w, goodOp(s))).rejects.toMatchObject({ message: expect.stringMatching(/delegated to Simple7702Account/) });
    }
    const failing = world();
    failing.svc.deps.getCode = async () => { throw new Error('rpc down'); };
    await expect(pmData(failing, goodOp(USER))).rejects.toMatchObject({ message: expect.stringMatching(/could not read the sender/) });
    expect(w.signedRows.size + failing.signedRows.size).toBe(0);
  });

  it('P-1/P-2 (EVM PoC at policy level): the exact Hardhat drain operation is not signable any more', async () => {
    // gas-drain.hardhat.cjs signed 10 of these: sender = EVIL_ACCOUNT, caps 1M/500k/500k/150k, 0.1 gwei.
    const w = world();
    const poc = greedy(ATTACKER, { nonce: hex(1n << 64n) });
    await expect(pmData(w, poc)).rejects.toThrow(/not sponsored/);
    // …and even from a properly delegated account those gas fields are refused.
    await expect(pmData(w, greedy(USER))).rejects.toThrow(/above the sponsorship cap/);
  });

  it('P-2: fees are bounded by the live basefee and the worst-case charge per op is a tiny fraction of the deposit', async () => {
    const w = world();
    const L = DEFAULT_PAYMASTER_LIMITS;
    // At the caps, at the absolute fee ceiling, one op can cost the deposit at most maxOpCostWei.
    const maxGas = USEROP_CAPS.callGasLimit + USEROP_CAPS.verificationGasLimit + USEROP_CAPS.preVerificationGas + USEROP_CAPS.paymasterVerificationGasLimit;
    expect(maxGas).toBe(550_000n);
    expect(L.maxOpCostWei * 200n).toBeLessThanOrEqual(DEPOSIT); // ≤ 0.5% of the deposit per signature
    // With today's basefee the signable maxFeePerGas is 2 × 323 + 0.002 gwei ≈ the market, not 100×.
    const ceiling = BASE_FEE * 2n + L.tipCap;
    await expect(pmData(w, goodOp(USER, { maxFeePerGas: hex(ceiling + 1n) }))).rejects.toThrow(/maxFeePerGas above/);
    const atCeiling = goodOp(USER, { nonce: hex(7n << 64n), maxFeePerGas: hex(ceiling), callGasLimit: hex(USEROP_CAPS.callGasLimit), verificationGasLimit: hex(USEROP_CAPS.verificationGasLimit), preVerificationGas: hex(USEROP_CAPS.preVerificationGas) });
    expect(worstCaseCost(atCeiling)).toBe(maxGas * ceiling);
    expect(worstCaseCost(atCeiling) * 1000n).toBeLessThan(DEPOSIT); // < 0.1% (contracts regression PM-01 bound)
    await expect(pmData(w, atCeiling)).resolves.toHaveProperty('paymasterData');
    // A per-op cost limit below that refuses it.
    const tight = world();
    tight.svc.deps.limits = { ...tight.svc.deps.limits, maxOpCostWei: 1_000_000_000n };
    await expect(pmData(tight, goodOp(USER))).rejects.toThrow(/worst-case cost/);
    // A fee too low to be included is refused too.
    await expect(pmData(w, goodOp(USER, { maxFeePerGas: hex(BASE_FEE), maxPriorityFeePerGas: '0x0' }))).rejects.toThrow(/below the current basefee/);
  });

  it('P-3: the caps are reserved atomically before signing — a burst of 30 nonce keys gets exactly the cap (3), global 5 holds', async () => {
    const w = world({ perWalletDaily: 3, globalDaily: 5 });
    const ops = Array.from({ length: 30 }, (_, i) => goodOp(USER, { nonce: hex(BigInt(i + 1) << 64n) }));
    const res = await Promise.allSettled(ops.map((o) => pmData(w, o)));
    expect(res.filter((r) => r.status === 'fulfilled').length).toBe(3);
    expect(w.mem.rows.length).toBe(3);
    // The global cap across wallets: 10 more delegated wallets, only 2 more slots.
    const others = Array.from({ length: 10 }, (_, i) => `0x${(0xa000 + i).toString(16).padStart(40, '0')}` as Hex);
    for (const o of others) w.code[o.toLowerCase()] = DELEGATED;
    const res2 = await Promise.allSettled(others.map((o) => pmData(w, goodOp(o))));
    expect(res2.filter((r) => r.status === 'fulfilled').length).toBe(2);
    // A retry for an already signed sender + nonce reuses its slot (only one op per nonce can execute).
    await expect(pmData(w, ops[0])).resolves.toHaveProperty('paymasterData');
    expect(w.mem.rows.length).toBe(5);
  });

  it('P-4: paymasterPostOpGasLimit must be 0, the priority fee is capped, a zero fee is refused', async () => {
    const w = world();
    await expect(pmData(w, goodOp(USER, { paymasterPostOpGasLimit: hex(1n) }))).rejects.toThrow(/paymasterPostOpGasLimit/);
    await expect(pmData(w, goodOp(USER, { maxPriorityFeePerGas: hex(2n ** 100n), maxFeePerGas: hex(2n ** 100n) }))).rejects.toThrow(/not sponsored/);
    await expect(pmData(w, goodOp(USER, { maxFeePerGas: '0x0', maxPriorityFeePerGas: '0x0' }))).rejects.toThrow(/below the current basefee/);
    await expect(pmData(w, goodOp(USER, { paymasterVerificationGasLimit: hex(USEROP_CAPS.paymasterVerificationGasLimit + 1n) }))).rejects.toThrow(/paymasterVerificationGasLimit/);
  });

  it('P-5: only the exact call the card derives for this sender — no router entry points, batches, other args, ETH, trailing bytes, self-calls', async () => {
    const w = world();
    const route = encodeFunctionData({ abi: parseAbi(['function route(address,bytes,address,bytes32,uint16) payable']), functionName: 'route',
      args: ['0x000000000000000000000000000000000000dead', '0xdeadbeef', USER, `0x${'00'.repeat(32)}`, 500] });
    const batch = encodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, functionName: 'executeBatch', args: [[{ target: JEBI_NFT_ADDRESS, value: 0n, data: mintData(USER) }]] });
    const cases: [string, Partial<RpcUserOperation>, RegExp][] = [
      ['router entry point', { callData: exec(V2, 10n ** 18n, route) }, /not the sponsorable call/],
      ['bare selector', { callData: exec(V2, 0n, route.slice(0, 10) as Hex) }, /not the sponsorable call/],
      ['executeBatch', { callData: batch }, /exactly Simple7702Account.execute/],
      ['mint to someone else', { callData: exec(JEBI_NFT_ADDRESS, 0n, mintData(ATTACKER)) }, /not the sponsorable call/],
      ['ETH with the mint', { callData: exec(JEBI_NFT_ADDRESS, 1n, mintData(USER)) }, /not the sponsorable call/],
      ['trailing bytes', { callData: concat([exec(JEBI_NFT_ADDRESS, 0n, mintData(USER)), '0x00']) }, /exactly Simple7702Account.execute/],
      ['nested execute on itself', { callData: exec(USER, 0n, exec(JEBI_NFT_ADDRESS, 0n, mintData(USER))) }, /not the sponsorable call/],
      ['factory / in-op authorization', { factory: '0x7702', factoryData: '0x' }, /authorization is not sponsored/],
    ];
    for (const [, over, re] of cases) await expect(pmData(w, goodOp(USER, over))).rejects.toThrow(re);
    // No card context, an unknown card, a non-sponsorable card step.
    await expect(pmData(w, goodOp(USER), {})).rejects.toThrow(/context must name the card/);
    await expect(pmData(w, goodOp(USER), { card: 'nope0000', stage: 0 })).rejects.toThrow(/unknown card/);
    await expect(pmData(w, goodOp(USER), { card: tipCard.shortId, stage: 0 })).rejects.toThrow(/not sponsorable/);
    expect(w.signedRows.size).toBe(0);
  });

  it('stub data runs the same sender/call/card checks (only gas is not known yet); a low deposit pauses signing', async () => {
    const w = world();
    const stub = (o: RpcUserOperation) => handlePaymasterRpc('pm_getPaymasterStubData', [o, ENTRY_POINT_V08, '0x164ce', CONTEXT], w.svc);
    await expect(stub(goodOp(USER, { callGasLimit: '0x0', verificationGasLimit: '0x0', preVerificationGas: '0x0', maxFeePerGas: '0x0' }))).resolves.toMatchObject({ paymaster: PM, isFinal: false, paymasterPostOpGasLimit: '0x0' });
    await expect(stub(goodOp(ATTACKER))).rejects.toThrow(/delegated to Simple7702Account/);
    expect(w.signedRows.size).toBe(0);
    const poor = world({ deposit: 10n });
    await expect(pmData(poor, goodOp(USER))).rejects.toThrow(/deposit low/);
  });

  it('the signature window is short (validUntil = now + ttl, default 120 s)', async () => {
    const w = world();
    const res = await pmData(w, goodOp(USER));
    const validUntil = BigInt(`0x${res.paymasterData.slice(2, 66)}`);
    expect(validUntil).toBe(NOW + BigInt(DEFAULT_PAYMASTER_LIMITS.ttlSeconds));
    expect(DEFAULT_PAYMASTER_LIMITS.ttlSeconds).toBeLessThanOrEqual(120);
  });
});

describe('REGRESSION private bundler (web audit B-1…B-3)', () => {
  async function signed(w: ReturnType<typeof world>, o: RpcUserOperation) {
    const pm = await pmData(w, o);
    return { ...o, paymaster: pm.paymaster, paymasterData: pm.paymasterData } as RpcUserOperation;
  }
  function bundler(w: ReturnType<typeof world>, over: Partial<BundlerDeps> = {}) {
    const sent: { gas: bigint; fees: { maxFeePerGas: bigint } }[] = [];
    let chain: Promise<unknown> = Promise.resolve();
    const deps: BundlerDeps = {
      policy: w.deps, paymaster: PM, paymasterSigner: signer.address,
      sponsorableCalls: new Set([`${JEBI_NFT_ADDRESS.toLowerCase()}:0x6a627842`]),
      userOpHash: async (op) => `0x${(op.nonce + 1n).toString(16).padStart(64, '0')}` as Hex,
      findSigned: async (sender, nonce) => {
        const r = w.signedRows.get(`${sender.toLowerCase()}:${BigInt(nonce).toString(16)}`);
        return r ? { ...r } : null;
      },
      // Same semantics as the Prisma claim: one locked step, 'signed' → 'sending', one in flight per sender.
      claim: (row, sender) => {
        const run = chain.then(async () => {
          await tick();
          const busy = [...w.signedRows.values()].some((r) => r.sender === sender.toLowerCase() && (r.status === 'sending' || r.status === 'submitted'));
          const r = w.signedRows.get(row.id)!;
          if (busy || r.status !== 'signed') return false;
          r.status = 'sending';
          return true;
        });
        chain = run.catch(() => {});
        return run;
      },
      simulate: async () => {},
      send: async (_op, gas, fees) => { sent.push({ gas, fees }); return `0x${'22'.repeat(32)}`; },
      markSubmitted: async (id) => { w.signedRows.get(id)!.status = 'submitted'; },
      markFailed: async (id) => { w.signedRows.get(id)!.status = 'failed'; },
      find: async () => null, receipt: async () => null,
      ...over,
    };
    return { deps, sent };
  }

  it('relays a JEBI-signed op with an explicit gas limit (op limits + overhead) and the op’s own fees', async () => {
    const w = world();
    const o = await signed(w, goodOp(USER));
    const b = bundler(w);
    await expect(handleBundlerRpc('eth_sendUserOperation', [o, ENTRY_POINT_V08], b.deps)).resolves.toMatch(/^0x/);
    expect(b.sent).toEqual([{ gas: 160_000n + 120_000n + 80_000n + 100_000n + HANDLE_OPS_OVERHEAD, fees: { maxFeePerGas: 2_000_000n, maxPriorityFeePerGas: 1_000_000n } }]);
  });

  it('B-1: an op whose fee is below the current basefee is never relayed, even with a valid JEBI signature', async () => {
    const w = world();
    // A signature over a zero-fee op, made directly with the key (the service itself would refuse to sign it).
    const free = goodOp(USER, { maxFeePerGas: '0x0', maxPriorityFeePerGas: '0x0' });
    const f = await signPaymasterFields(free, { paymaster: PM, chainId: 91342, nowSeconds: Number(NOW), ttlSeconds: 120, sign: (h) => signer.signMessage({ message: { raw: h } }) });
    w.signedRows.set(`${USER}:0`, { id: `${USER}:0`, shortId: mintCard.shortId, stage: 0, status: 'signed', sender: USER });
    const b = bundler(w);
    await expect(handleBundlerRpc('eth_sendUserOperation', [{ ...free, paymaster: PM, paymasterData: f.paymasterData }, ENTRY_POINT_V08], b.deps)).rejects.toThrow(/basefee/);
    expect(b.sent.length).toBe(0);
  });

  it('B-2: the same signed op sent 25 times concurrently is relayed exactly once; a second op of the sender waits for the first', async () => {
    const w = world({ perWalletDaily: 5 });
    const o = await signed(w, goodOp(USER));
    const o2 = await signed(w, goodOp(USER, { nonce: hex(1n << 64n) }));
    const b = bundler(w);
    const res = await Promise.allSettled(Array.from({ length: 25 }, () => handleBundlerRpc('eth_sendUserOperation', [o, ENTRY_POINT_V08], b.deps)));
    expect(res.filter((r) => r.status === 'fulfilled').length).toBe(1);
    expect(b.sent.length).toBe(1);
    await expect(handleBundlerRpc('eth_sendUserOperation', [o2, ENTRY_POINT_V08], b.deps)).rejects.toThrow(/in flight/);
    await expect(handleBundlerRpc('eth_sendUserOperation', [o, ENTRY_POINT_V08], b.deps)).rejects.toThrow(/already sent/);
  });

  it('B-2 (simulation divergence): a failed simulation burns the signed row; it can never be retried for free', async () => {
    const w = world();
    const o = await signed(w, goodOp(USER));
    const b = bundler(w, { simulate: async () => { throw new Error('AA23 reverted'); } });
    await expect(handleBundlerRpc('eth_sendUserOperation', [o, ENTRY_POINT_V08], b.deps)).rejects.toThrow(/simulation failed/);
    const again = bundler(w);
    await expect(handleBundlerRpc('eth_sendUserOperation', [o, ENTRY_POINT_V08], again.deps)).rejects.toThrow(/already sent/);
    expect(again.sent.length).toBe(0);
  });

  it('B-*: the bundler re-runs the full policy: undelegated since signing, or an op this service never signed, is refused', async () => {
    const w = world();
    const o = await signed(w, goodOp(USER));
    w.code[USER] = EVIL_CODE; // re-delegated to attacker code after the signature
    const b = bundler(w);
    await expect(handleBundlerRpc('eth_sendUserOperation', [o, ENTRY_POINT_V08], b.deps)).rejects.toThrow(/Simple7702Account/);
    const unsignedRow = world();
    const f = await signPaymasterFields(goodOp(USER), { paymaster: PM, chainId: 91342, nowSeconds: Number(NOW), ttlSeconds: 120, sign: (h) => signer.signMessage({ message: { raw: h } }) });
    await expect(handleBundlerRpc('eth_sendUserOperation', [{ ...goodOp(USER), paymaster: PM, paymasterData: f.paymasterData }, ENTRY_POINT_V08], bundler(unsignedRow).deps)).rejects.toThrow(/not signed by this JEBI service/);
    expect(b.sent.length).toBe(0);
  });

  it('B-3: eth_estimateUserOperationGas never calls eth_estimateGas: fixed limits for the sponsorable call, after the cheap checks', async () => {
    const w = world();
    const b = bundler(w);
    let codeReads = 0;
    b.deps.policy = { ...w.deps, getCode: async (a) => { codeReads++; return w.code[a.toLowerCase()]; } };
    const est = await handleBundlerRpc('eth_estimateUserOperationGas', [goodOp(USER), ENTRY_POINT_V08], b.deps) as Record<string, Hex>;
    expect(BigInt(est.callGasLimit)).toBeLessThanOrEqual(USEROP_CAPS.callGasLimit);
    expect(BigInt(est.preVerificationGas)).toBeLessThanOrEqual(USEROP_CAPS.preVerificationGas);
    expect(est.paymasterPostOpGasLimit).toBe('0x0');
    // The estimate itself is within the paymaster's caps and fee-independent.
    const o = goodOp(USER, { callGasLimit: est.callGasLimit, verificationGasLimit: est.verificationGasLimit, preVerificationGas: est.preVerificationGas, paymasterVerificationGasLimit: est.paymasterVerificationGasLimit });
    expect((await checkUserOp(o, ENTRY_POINT_V08, 91342, CONTEXT, w.deps)).ok).toBe(true);
    // Non-sponsorable calls and attacker senders are refused before or at the single code read.
    await expect(handleBundlerRpc('eth_estimateUserOperationGas', [goodOp(USER, { callData: exec(V2, 0n, '0xdeadbeef') }), ENTRY_POINT_V08], b.deps)).rejects.toThrow(/sponsorable block/);
    await expect(handleBundlerRpc('eth_estimateUserOperationGas', [goodOp(ATTACKER), ENTRY_POINT_V08], b.deps)).rejects.toThrow(/Simple7702Account/);
    expect(codeReads).toBe(2);
    expect(Object.keys(b.deps)).not.toContain('estimateCall');
  });

  it('packs what it sends exactly as signed (the signature covers the relayed op)', async () => {
    const w = world();
    const o = await signed(w, goodOp(USER));
    expect(packUserOp(o).paymasterAndData.toLowerCase().startsWith(PM.toLowerCase())).toBe(true);
  });
});
