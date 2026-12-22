/**
 * LIVE (read only): giwater.swap.eth-buy against GIWA Sepolia. Builds the buy exactly the way
 * POST /api/calls does (quotePost + toPostResponse), routed through the live JebiRouter and direct,
 * for every listed pool, and runs it with eth_simulateV1 from a fresh wallet:
 *  - the runner receives at least the quoted minimum of the picked token;
 *  - no ETH is left on the Universal Router (SETTLE pays with exactly what reached it);
 *  - the receipt logs and calldata are credited by the points verifier (and a wrong pick is not).
 * Routed runs override JebiRouter.allowedCall[UniversalRouter][execute] (mapping at storage slot 3)
 * until the admin runs `configure`; the direct runs use live state only. Nothing is signed or sent.
 *
 *   cd apps/web && npx vitest run -c test/regression/e2e/vitest.e2e.config.mts test/regression/e2e/giwater-eth-buy.e2e.ts
 */
import { describe, it, expect } from 'vitest';
import {
  concat, createPublicClient, encodeAbiParameters, encodeFunctionData, http, keccak256, pad, parseAbi, parseAbiParameters,
  parseEther, toHex, type Hex,
} from 'viem';
import { GIWATER_ETH_POOLS, PARTNER_ADDRESSES } from '@jebi/core';
import { quotePost, toPostResponse } from '@/lib/call-logic';
import { verifyExecution, verifyBatchExecution, type ReceiptClient } from '@/lib/points';

const RPC = 'https://sepolia-rpc.giwa.io/';
const client = createPublicClient({ transport: http(RPC) });
const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
const UR = PARTNER_ADDRESSES.giwaterUniversalRouter;
const EXECUTE = '0x3593564c' as const;
const RUNNER = '0x5eaf0000000000000000000000000000000e7b07' as const;
const CREATOR = '0x33bE20bAb24296974b1632d4DFFA9F8d7435dC30';
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;
const ERC20 = parseAbi(['function balanceOf(address) view returns (uint256)']);
const MC = parseAbi(['function getEthBalance(address) view returns (uint256)', 'function getBlockNumber() view returns (uint256)']);
const ROUTER_READ = parseAbi(['function allowedCall(address,bytes4) view returns (bool)']);

/** JebiRouter.allowedCall[target][selector] storage slot: mapping(address => mapping(bytes4 => bool)) at slot 3. */
const allowedSlot = (target: Hex, selector: Hex) => keccak256(concat([
  pad(selector, { dir: 'right', size: 32 }),
  keccak256(encodeAbiParameters(parseAbiParameters('address, uint256'), [target, 3n])),
]));

type Call = { from: Hex; to: Hex; data: Hex; value?: Hex };
type SimLog = { address: string; topics: string[]; data: string };
type SimResult = Array<{ calls: Array<{ status: Hex; error?: { message?: string }; returnData: Hex; logs?: SimLog[] }> }>;

async function simulate(calls: Call[], routerOverride: boolean) {
  const overrides: Record<string, unknown> = { [RUNNER]: { balance: toHex(parseEther('10')) } };
  if (routerOverride) overrides[ROUTER.address] = { stateDiff: { [allowedSlot(UR, EXECUTE)]: pad('0x1', { size: 32 }) } };
  const res = await client.request({
    method: 'eth_simulateV1' as never,
    params: [{ blockStateCalls: [{ stateOverrides: overrides, calls }], validation: false }, 'latest'] as never,
  }) as SimResult;
  return res[0].calls.map((c) => ({ ok: c.status === '0x1', error: c.error?.message, ret: c.returnData, logs: c.logs ?? [] }));
}

const card = (token: string, shortId: string) => ({
  shortId, creator: CREATOR, title: 'T', description: 'D', icon: 'https://x.test/i.png', template: 'chain',
  params: JSON.stringify({ stages: [{ blockId: 'giwater.swap.eth-buy', params: { token } }] }), createdAt: new Date(0),
});
const opts = (now: bigint, routed: boolean) => ({ baseUrl: 'https://jebi.app', stampSchemaUid: `0x${'1'.repeat(64)}` as `0x${string}`, now, ...(routed ? { router: ROUTER } : {}) });
const read = (to: Hex, data: Hex): Call => ({ from: RUNNER, to, data });

/** A receipt client over a simulated call, so the points verifier sees the real logs and calldata. */
const receiptOf = (sent: Call, logs: SimLog[], batch = false): ReceiptClient => ({
  getTransactionReceipt: async () => ({ status: 'success', from: RUNNER, to: batch ? RUNNER : sent.to, blockHash: `0x${'b1'.repeat(32)}`, logs }),
  getTransaction: async () => ({ input: sent.data, to: sent.to, from: RUNNER, value: BigInt(sent.value ?? '0x0') }),
  getBlock: async () => ({ timestamp: BigInt(Math.floor(Date.now() / 1000)) }),
});

describe('giwater.swap.eth-buy on GIWA Sepolia (eth_simulateV1)', () => {
  it('the live router does not allow the call yet (configure pending), or allows exactly it', async () => {
    const allowed = await client.readContract({ address: ROUTER.address, abi: ROUTER_READ, functionName: 'allowedCall', args: [UR, EXECUTE] });
    console.log(`JebiRouter.allowedCall(UniversalRouter, execute) = ${allowed}`);
    // The override below writes slot 3; prove the slot is the mapping by reading a pair the router allows.
    const earn = await client.getStorageAt({ address: ROUTER.address, slot: allowedSlot(PARTNER_ADDRESSES.giwaterEarnUsd, '0x6e553f65') });
    expect(BigInt(earn ?? '0x0')).toBe(1n);
  });

  for (const pool of GIWATER_ETH_POOLS) {
    for (const routed of [true, false]) {
      it(`${pool.symbol}, ${routed ? 'routed through JebiRouter' : 'direct'}: the quoted minimum fills, nothing stays on the Universal Router, points credit it`, async () => {
        const shortId = `gw${pool.symbol.toLowerCase()}${routed ? 'r' : 'd'}`.padEnd(8, '0');
        const blink = card(pool.token, shortId);
        const now = BigInt(Math.floor(Date.now() / 1000));
        const quotes = await quotePost(blink, { amount: '0.001' }, RUNNER, client, opts(now, routed));
        expect(quotes?.[0]).toMatchObject({ symbol: pool.symbol, decimals: pool.decimals });
        const res = toPostResponse(blink, { amount: '0.001' }, RUNNER, { ...opts(now, routed), quotes });
        console.log(`${pool.symbol} ${routed ? 'routed' : 'direct'}: ${res.message}`);
        expect(res.transaction.to).toBe(routed ? ROUTER.address : UR);
        expect(BigInt(res.transaction.value)).toBe(parseEther('0.001')); // fee-inclusive: the typed total
        const sent: Call = { from: RUNNER, to: res.transaction.to as Hex, data: res.transaction.data as Hex, value: toHex(BigInt(res.transaction.value)) };
        const urBefore = await client.getBalance({ address: UR });
        const out = await simulate([
          sent,
          read(pool.token, encodeFunctionData({ abi: ERC20, functionName: 'balanceOf', args: [RUNNER] })),
          read(MULTICALL3, encodeFunctionData({ abi: MC, functionName: 'getEthBalance', args: [UR] })),
        ], routed);
        expect(out[0].ok, JSON.stringify(out[0].error)).toBe(true);
        const got = BigInt(out[1].ret);
        console.log(`  received ${got} raw ${pool.symbol} (minimum ${quotes![0].minimum}, quoted ${quotes![0].expected}); UR ETH ${urBefore} -> ${BigInt(out[2].ret)}`);
        expect(got).toBeGreaterThanOrEqual(quotes![0].minimum);
        expect(BigInt(out[2].ret)).toBe(urBefore);

        const logs = out[0].logs;
        const base = { blink, txHash: `0x${'cd'.repeat(32)}`, ...(routed ? { router: ROUTER } : {}) };
        await expect(verifyExecution({ ...base, clientFor: () => receiptOf(sent, logs) }))
          .resolves.toMatchObject({ routed, executor: RUNNER.toLowerCase(), stage: 0 });
        // The same real logs evidence the stage in a batch (to == from)…
        await expect(verifyBatchExecution({ ...base, stages: [0], clientFor: () => receiptOf(sent, logs, true) }))
          .resolves.toMatchObject({ stages: [{ stage: 0, credited: true }] });
        // …but not for a card that picked another pool.
        const other = GIWATER_ETH_POOLS.find((p) => p.token !== pool.token)!;
        await expect(verifyExecution({ ...base, blink: card(other.token, shortId), clientFor: () => receiptOf(sent, logs) })).rejects.toThrow();
        await expect(verifyBatchExecution({ ...base, blink: card(other.token, shortId), stages: [0], clientFor: () => receiptOf(sent, logs, true) })).rejects.toThrow();
      });
    }
  }
});
