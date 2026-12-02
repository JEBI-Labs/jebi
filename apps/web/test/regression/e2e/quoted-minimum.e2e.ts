/**
 * LIVE (read only): the quoted minimum against GIWA Sepolia. Builds real buy transactions the way
 * POST /api/calls does (quotePost + toPostResponse, routed through the live JebiRouter and direct),
 * then runs them with eth_simulateV1 from a fresh wallet: the quoted minimum fills, and a minimum
 * just above the quote reverts. Nothing is signed or sent.
 *
 *   cd apps/web && npx vitest run -c test/regression/e2e/vitest.e2e.config.mts test/regression/e2e/quoted-minimum.e2e.ts
 */
import { describe, it, expect } from 'vitest';
import { createPublicClient, http, parseAbi, encodeFunctionData, parseEther, toHex, type Hex } from 'viem';
import { AMMORA_CURVES, CHAIN_ID, PARTNER_ADDRESSES } from '@jebi/core';
import { quotePost, toPostResponse } from '@/lib/call-logic';

const RPC = 'https://sepolia-rpc.giwa.io/';
const client = createPublicClient({ transport: http(RPC) });
const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
const DEXGATE = '0x28ba204D436bEd962c97a14688137DA04d5451dE' as const;
const SAE_TOKEN = '0x4aEe43f072916F8A685Ef6AddAeFe49f7b6AD8ef' as const; // the launchpad's newest token at writing
const RUNNER = '0x5eaf0000000000000000000000000000000c0ffe' as const;
const CREATOR = '0x33bE20bAb24296974b1632d4DFFA9F8d7435dC30';
const STATUS = parseAbi(['function status() view returns (uint8)']);
const WETH = parseAbi(['function deposit() payable']);
const CLAIM = parseAbi(['function claim()']);

type Call = { from: `0x${string}`; to: `0x${string}`; data: Hex; value?: Hex };
type SimResult = Array<{ calls: Array<{ status: Hex; error?: { message?: string }; returnData: Hex }> }>;

async function simulate(calls: Call[]) {
  const res = await client.request({
    method: 'eth_simulateV1' as never,
    params: [{ blockStateCalls: [{ stateOverrides: { [RUNNER]: { balance: toHex(parseEther('10')) } }, calls }], validation: false }, 'latest'] as never,
  }) as SimResult;
  return res[0].calls.map((c) => ({ ok: c.status === '0x1', error: c.error?.message }));
}

const card = (stages: unknown[]) => ({ shortId: 'live1234', creator: CREATOR, title: 'T', description: 'D', icon: 'https://x.test/i.png', template: 'chain', params: JSON.stringify({ stages }) });
const opts = (now: bigint, routed: boolean) => ({ baseUrl: 'https://jebi.app', stampSchemaUid: `0x${'1'.repeat(64)}` as `0x${string}`, now, ...(routed ? { router: ROUTER } : {}) });
const sends = (res: ReturnType<typeof toPostResponse>): Call[] => [
  ...(res.approvals ?? []).map((a) => ({ from: RUNNER, to: a.to, data: a.data })),
  { from: RUNNER, to: res.transaction.to, data: res.transaction.data, value: toHex(BigInt(res.transaction.value)) },
];

describe('quoted minimum on GIWA Sepolia (eth_simulateV1)', () => {
  it('Ammora curve buy: the quoted minimum fills, routed and direct; a minimum above the quote reverts', async () => {
    // DexGate (the card in question) when it still trades, else the first curve still trading.
    const statuses = await Promise.all(AMMORA_CURVES.map((c) => client.readContract({ address: c.value as `0x${string}`, abi: STATUS, functionName: 'status' })));
    const dexgate = statuses[AMMORA_CURVES.findIndex((c) => c.value === DEXGATE)];
    const curve = dexgate === 1 ? DEXGATE : (AMMORA_CURVES[statuses.indexOf(1)].value as `0x${string}`);
    console.log(`DexGate status ${dexgate}; simulating on ${AMMORA_CURVES.find((c) => c.value === curve)!.label} ${curve}`);
    const blink = card([{ blockId: 'ammora.curve.buy', params: { curve } }]);
    const now = BigInt(Math.floor(Date.now() / 1000));
    const wrap: Call = { from: RUNNER, to: PARTNER_ADDRESSES.weth, data: encodeFunctionData({ abi: WETH, functionName: 'deposit' }), value: toHex(parseEther('0.02')) };

    for (const routed of [true, false]) {
      const quotes = await quotePost(blink, { amount: '0.01' }, RUNNER, client, opts(now, routed));
      expect(quotes?.[0].minimum).toBeGreaterThan(0n);
      const res = toPostResponse(blink, { amount: '0.01' }, RUNNER, { ...opts(now, routed), quotes });
      console.log(routed ? 'routed:' : 'direct:', res.review!.summary);
      const ok = await simulate([wrap, ...sends(res)]);
      expect(ok.every((c) => c.ok), JSON.stringify(ok)).toBe(true);

      // The quote is exact for this block: requiring 1 more than it reverts (SlippageExceeded).
      const tooHigh = quotes!.map((q) => ({ ...q, minimum: q.expected + 1n }));
      const bad = await simulate([wrap, ...sends(toPostResponse(blink, { amount: '0.01' }, RUNNER, { ...opts(now, routed), quotes: tooHigh }))]);
      expect(bad.at(-1)!.ok).toBe(false);
      console.log('  minimum = quote + 1:', bad.at(-1)!.error);
      // And the exact quote itself still fills (the 1% is margin for price moves, not for rounding).
      const exact = quotes!.map((q) => ({ ...q, minimum: q.expected }));
      expect((await simulate([wrap, ...sends(toPostResponse(blink, { amount: '0.01' }, RUNNER, { ...opts(now, routed), quotes: exact }))])).every((c) => c.ok)).toBe(true);
    }
  });

  it('a graduated curve (DexGate now) cannot be quoted: 409 with the card text, nothing built', async () => {
    const status = await client.readContract({ address: DEXGATE, abi: STATUS, functionName: 'status' });
    if (status === 1) return; // still trading: covered above
    const blink = card([{ blockId: 'ammora.curve.buy', params: { curve: DEXGATE } }]);
    const e = await quotePost(blink, { amount: '0.01' }, RUNNER, client, opts(BigInt(Math.floor(Date.now() / 1000)), true)).catch((x) => x);
    expect((e as { status?: number }).status).toBe(409);
  });

  it('SAE launchpad buy: the quoted minimum fills through the router; a minimum above the quote reverts', async () => {
    const blink = card([{ blockId: 'sae.teth.claim', params: {} }, { blockId: 'sae.launchpad.buy', params: { token: SAE_TOKEN } }]);
    const now = BigInt(Math.floor(Date.now() / 1000));
    const claim: Call = { from: RUNNER, to: PARTNER_ADDRESSES.saeTestEth, data: encodeFunctionData({ abi: CLAIM, functionName: 'claim' }) };
    const quotes = await quotePost(blink, { stage: '1', amount: '0.01' }, RUNNER, client, opts(now, true));
    const res = toPostResponse(blink, { stage: '1', amount: '0.01' }, RUNNER, { ...opts(now, true), quotes });
    console.log('SAE routed:', res.review!.summary);
    const ok = await simulate([claim, ...sends(res)]);
    expect(ok.every((c) => c.ok), JSON.stringify(ok)).toBe(true);
    const tooHigh = quotes!.map((q) => ({ ...q, minimum: q.expected + 1n }));
    const bad = await simulate([claim, ...sends(toPostResponse(blink, { stage: '1', amount: '0.01' }, RUNNER, { ...opts(now, true), quotes: tooHigh }))]);
    expect(bad.at(-1)!.ok).toBe(false);
    console.log('  minimum = quote + 1:', bad.at(-1)!.error);
  });

  it('runs on GIWA Sepolia', () => expect(CHAIN_ID).toBe(91342));
});
