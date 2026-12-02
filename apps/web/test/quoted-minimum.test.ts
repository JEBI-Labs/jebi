/**
 * Quoted minimums on buy cards: the server quotes the target's own view with the amounts the
 * transaction carries (net of the router commission when routed fee-inclusive), puts the minimum
 * less 1% into the call, and leads the review with it. No quote, no build.
 */
import { describe, it, expect } from 'vitest';
import { decodeFunctionData, encodeFunctionResult, parseAbi, parseEther, type Hex } from 'viem';
import { JEBI_ROUTER_V2_ABI, NO_QUOTE, AMMORA_ROUTED_CURVES, type QuoteClient } from '@jebi/core';
import { CallError, quotePost, toPostResponse, formatTokenAmount } from '../src/lib/call-logic';

const CREATOR = '0x1111111111111111111111111111111111111111';
const ACCT = '0x2222222222222222222222222222222222222222' as const;
const ROUTER = { address: '0x9999999999999999999999999999999999999999' as const, feeBps: 100 };
const SDOG = '0x9dfC7ee2Fb3c999C41AfBACDA1adc37654197EA5';
const base = { shortId: 'quo12345', creator: CREATOR, title: 'T', description: 'D', icon: 'https://x.test/i.png' };
const chain = (stages: unknown[]) => ({ ...base, template: 'chain', params: JSON.stringify({ stages }) });
const sae = chain([{ blockId: 'sae.teth.claim', params: {} }, { blockId: 'sae.launchpad.buy', params: { token: SDOG } }]);
const curve = AMMORA_ROUTED_CURVES[0];
const ammora = chain([{ blockId: 'ammora.curve.buy', params: { curve } }]);
const postOpts = (over: Record<string, unknown> = {}) => ({ baseUrl: 'https://jebi.test', stampSchemaUid: ('0x' + '1'.repeat(64)) as `0x${string}`, now: 1000n, ...over });

const SAE_QUOTE = parseAbi(['function quoteBuy(address token, uint256 amountIn) view returns (uint256 tokensOut)']);
const CURVE_QUOTE = parseAbi(['function quoteExactInput(uint256 includedAmountIn, bool baseForQuote) view returns ((uint256 amountIn, uint256 amountOut, uint256 amountLeft, uint128 nextSqrtPrice) result, uint256 fee)']);
const META = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function baseToken() view returns (address)']);
const SAE_BUY = parseAbi(['function buy(address token, uint256 amountIn, uint256 minTokensOut) payable']);

/** A fake GIWA RPC that prices quotes at `out` and records the amounts it was asked about. */
function rpc(out: bigint | Error, symbol = 'SDOG'): QuoteClient & { quoted: bigint[] } {
  const quoted: bigint[] = [];
  return {
    quoted,
    async call({ data }: { to: `0x${string}`; data: Hex }) {
      if (out instanceof Error) throw out;
      for (const abi of [SAE_QUOTE, CURVE_QUOTE] as const) {
        try {
          const d = decodeFunctionData({ abi, data });
          if (d.functionName === 'quoteBuy') { quoted.push(d.args[1]); return { data: encodeFunctionResult({ abi: SAE_QUOTE, functionName: 'quoteBuy', result: out }) }; }
          if (d.functionName === 'quoteExactInput') {
            quoted.push(d.args[0]);
            return { data: encodeFunctionResult({ abi: CURVE_QUOTE, functionName: 'quoteExactInput', result: [{ amountIn: d.args[0], amountOut: out, amountLeft: 0n, nextSqrtPrice: 1n }, 0n] }) };
          }
        } catch { /* try the next */ }
      }
      const f = decodeFunctionData({ abi: META, data }).functionName;
      if (f === 'baseToken') return { data: ('0x' + SDOG.slice(2).toLowerCase().padStart(64, '0')) as Hex };
      if (f === 'symbol') return { data: encodeFunctionResult({ abi: META, functionName: 'symbol', result: symbol }) };
      return { data: encodeFunctionResult({ abi: META, functionName: 'decimals', result: 18 }) };
    },
  };
}

describe('quotePost', () => {
  it('quotes with the amount the launchpad actually receives when routed: the typed figure less the 1% commission', async () => {
    const client = rpc(1_000_000n * 10n ** 18n);
    const quotes = await quotePost(sae, { stage: '1', amount: '0.01' }, ACCT, client, { now: 1000n, router: ROUTER });
    // Typed 0.01 tETH is the total; the launchpad gets 0.0099009900990099 (see token-route.test.ts).
    expect(client.quoted).toEqual([9_900_990_099_009_900n]);
    expect(quotes).toEqual([{ arg: 'minTokensOut', expected: 1_000_000n * 10n ** 18n, minimum: 990_000n * 10n ** 18n, slippageBps: 100, token: SDOG, symbol: 'SDOG', decimals: 18 }]);

    // That minimum is what the routed call carries, and the review leads with it.
    const res = toPostResponse(sae, { stage: '1', amount: '0.01' }, ACCT, postOpts({ router: ROUTER, quotes }));
    const routed = decodeFunctionData({ abi: JEBI_ROUTER_V2_ABI, data: res.transaction.data });
    const inner = decodeFunctionData({ abi: SAE_BUY, data: routed.args[1] as Hex });
    expect(inner.args).toEqual([SDOG, 9_900_990_099_009_900n, 990_000n * 10n ** 18n]);
    expect(res.review!.summary.startsWith('You receive at least 990,000 SDOG (quoted now, less 1% slippage). ')).toBe(true);
    expect(res.review!.receive).toEqual([{ token: SDOG.toLowerCase(), symbol: 'SDOG', decimals: 18, minimum: (990_000n * 10n ** 18n).toString(), expected: (1_000_000n * 10n ** 18n).toString(), slippageBps: 100 }]);
  });

  it('quotes the full typed amount when the stage is not routed', async () => {
    const client = rpc(500n * 10n ** 18n, 'DXGT');
    const quotes = await quotePost(ammora, { amount: '0.01' }, ACCT, client, { now: 1000n });
    expect(client.quoted).toEqual([parseEther('0.01')]);
    expect(quotes![0]).toMatchObject({ arg: 'minimumAmountOut', minimum: 495n * 10n ** 18n, symbol: 'DXGT', token: SDOG });
    const res = toPostResponse(ammora, { amount: '0.01' }, ACCT, postOpts({ quotes }));
    expect(res.transaction.to).toBe(curve);
    expect(res.review!.summary).toMatch(/^You receive at least 495 DXGT/);
  });

  it('a stage that quotes nothing returns undefined (the claim step of the SAE card)', async () => {
    await expect(quotePost(sae, { stage: '0' }, ACCT, rpc(1n), { now: 1000n })).resolves.toBeUndefined();
  });

  it('no quote, no build: an RPC failure or a zero quote is a 409 with the card text, never a floor of 1', async () => {
    for (const client of [rpc(new Error('rpc down')), rpc(0n)]) {
      const e = await quotePost(ammora, { amount: '0.01' }, ACCT, client, { now: 1000n }).catch((x) => x);
      expect(e).toBeInstanceOf(CallError);
      expect((e as CallError).status).toBe(409);
      expect((e as CallError).message).toBe(NO_QUOTE);
    }
    let thrown: unknown;
    try { toPostResponse(ammora, { amount: '0.01' }, ACCT, postOpts()); } catch (e) { thrown = e; }
    expect(thrown).toBeInstanceOf(CallError);
    expect((thrown as CallError).status).toBe(409);
    expect((thrown as CallError).message).toBe(NO_QUOTE);
  });
});

describe('formatTokenAmount', () => {
  it('thousands separated, at most 4 decimals, no trailing zeros', () => {
    expect(formatTokenAmount(9_412_049_123n * 10n ** 14n, 18)).toBe('941,204.9123');
    expect(formatTokenAmount(10n ** 18n, 18)).toBe('1');
    expect(formatTokenAmount(1_500_000n, 6)).toBe('1.5');
    expect(formatTokenAmount(1n, 18)).toBe('<0.0001');
    expect(formatTokenAmount(0n, 18)).toBe('0');
  });
});
