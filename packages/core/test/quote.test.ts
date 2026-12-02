import { describe, it, expect } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, parseAbi, parseEther, type Hex } from 'viem';
import {
  blockQuoteCalls, buildBlockTx, quoteBlock, quotedArgs, quotedMinimum, readQuoteOutput, validateBlockDef,
  NO_QUOTE, QUOTE_SLIPPAGE_BPS, QuoteError, type BlockDef, type QuoteClient,
} from '../src/blocks';
import { blockRegistry } from '../src/registry';
import { AMMORA_CURVES } from '../src/blocks.seed';

const A = '0x1111111111111111111111111111111111111111';
const B = '0x2222222222222222222222222222222222222222';
const TOKEN = '0x3333333333333333333333333333333333333333';
const NOW = 1_700_000_000n;
const get = (id: string) => blockRegistry.get(id)!;
const CURVE = AMMORA_CURVES[0].value as `0x${string}`;
const ctx = (creatorParams: Record<string, string>, userParams: Record<string, string>) =>
  ({ creatorParams, userParams, account: A, creator: B, now: NOW });

const CURVE_QUOTE = parseAbi(['function quoteExactInput(uint256 includedAmountIn, bool baseForQuote) view returns ((uint256 amountIn, uint256 amountOut, uint256 amountLeft, uint128 nextSqrtPrice) result, uint256 fee)']);
const ERC20 = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function baseToken() view returns (address)']);
const SAE_QUOTE = parseAbi(['function quoteBuy(address token, uint256 amountIn) view returns (uint256 tokensOut)']);

/** A fake RPC: answers the quote, the token lookup and symbol/decimals; records what was asked. */
function fakeClient(answer: (to: string, data: Hex) => Hex | Error): QuoteClient & { calls: Array<{ to: string; data: Hex }> } {
  const calls: Array<{ to: string; data: Hex }> = [];
  return {
    calls,
    async call({ to, data }) {
      calls.push({ to, data });
      const a = answer(to, data);
      if (a instanceof Error) throw a;
      return { data: a };
    },
  };
}

function curveAnswer(amountOut: bigint) {
  return (_to: string, data: Hex): Hex => {
    try {
      const d = decodeFunctionData({ abi: CURVE_QUOTE, data });
      if (d.functionName === 'quoteExactInput') {
        return encodeFunctionResult({ abi: CURVE_QUOTE, functionName: 'quoteExactInput', result: [{ amountIn: d.args[0], amountOut, amountLeft: 0n, nextSqrtPrice: 1n }, 3n] });
      }
    } catch { /* not the quote */ }
    const f = decodeFunctionData({ abi: ERC20, data }).functionName;
    if (f === 'baseToken') return encodeAbiParameters([{ type: 'address' }], [TOKEN]);
    if (f === 'symbol') return encodeFunctionResult({ abi: ERC20, functionName: 'symbol', result: 'DXGT' });
    return encodeFunctionResult({ abi: ERC20, functionName: 'decimals', result: 18 });
  };
}

describe('quoted minimums: block definitions', () => {
  it('the Ammora curve buy and the SAE buy quote their minimum; nothing is sent with a floor of 1', () => {
    expect(quotedArgs(get('ammora.curve.buy')).map((q) => q.arg)).toEqual(['minimumAmountOut']);
    expect(quotedArgs(get('sae.launchpad.buy')).map((q) => q.arg)).toEqual(['minTokensOut']);
    expect(QUOTE_SLIPPAGE_BPS).toBe(100);
  });

  it('validation: uint arg only, top level only, quote params must be the call\'s own, output must exist', () => {
    const base = get('sae.launchpad.buy');
    const quote = (base.args[2] as { quote: object }).quote;
    const withArg = (arg: object, abi = base.abi) => ({ ...base, id: 'x.y', abi, args: [base.args[0], base.args[1], arg] }) as BlockDef;
    expect(() => validateBlockDef(withArg({ source: 'quoted', name: 'minTokensOut', quote }))).not.toThrow();
    expect(() => validateBlockDef(withArg({ source: 'quoted', name: 'minTokensOut', quote }, 'function buy(address token, uint256 amountIn, address minTokensOut) payable')))
      .toThrow('quoted needs a uint arg');
    expect(() => validateBlockDef(withArg({ source: 'quoted', name: 'minTokensOut', quote: { ...quote, output: 'nope' } }))).toThrow('must name a uint output');
    expect(() => validateBlockDef(withArg({ source: 'quoted', name: 'minTokensOut', quote: { ...quote, abi: 'function quoteBuy(address token, uint256 amountIn) returns (uint256 tokensOut)' } })))
      .toThrow('must be view');
    const foreign = { ...quote, args: [(quote as { args: unknown[] }).args[0], { source: 'user', name: 'amountIn', param: 'other', label: 'Other', unit: 'ether' }] };
    expect(() => validateBlockDef(withArg({ source: 'quoted', name: 'minTokensOut', quote: foreign }))).toThrow("the quote's param other must be one of the call's params");
    expect(() => validateBlockDef(withArg({ source: 'quoted', name: 'minTokensOut', quote: { ...quote, outToken: { param: 'amount' } } }))).toThrow('must be an address param');
    const nested = {
      ...base, id: 'x.z', abi: 'function buy((uint256 minOut) p)',
      args: [{ source: 'tuple', components: [{ source: 'quoted', name: 'minOut', quote }] }],
    } as unknown as BlockDef;
    expect(() => validateBlockDef(nested)).toThrow('must be a top-level arg');
  });

  it('a block with a quoted arg does not build without its quote (no silent floor of 1)', () => {
    expect(() => buildBlockTx(get('ammora.curve.buy'), ctx({ curve: CURVE }, { amount: '0.01' }))).toThrow(NO_QUOTE);
    expect(() => buildBlockTx(get('sae.launchpad.buy'), { ...ctx({ token: TOKEN }, { amount: '0.1' }), quotes: { minTokensOut: 0n } })).toThrow(NO_QUOTE);
  });

  it('quotedMinimum takes 1% off, rounded down', () => {
    expect(quotedMinimum(10_000n)).toBe(9_900n);
    expect(quotedMinimum(99n)).toBe(98n);
    expect(quotedMinimum(1n)).toBe(0n);
    expect(() => quotedMinimum(1n, 10_000)).toThrow(QuoteError);
  });
});

describe('quoteBlock', () => {
  it('Ammora: quotes the curve with the same amount the tx carries, takes 1% off, names the base token', async () => {
    const b = get('ammora.curve.buy');
    const c = ctx({ curve: CURVE }, { amount: '0.01' });
    const [q] = blockQuoteCalls(b, c);
    expect(q.call.to).toBe(CURVE);
    expect(decodeFunctionData({ abi: CURVE_QUOTE, data: q.call.data }).args).toEqual([parseEther('0.01'), false]);

    const client = fakeClient(curveAnswer(1_000_000n * 10n ** 18n));
    const [m] = await quoteBlock(client, b, c);
    expect(m).toEqual({
      arg: 'minimumAmountOut', expected: 1_000_000n * 10n ** 18n, minimum: 990_000n * 10n ** 18n,
      slippageBps: 100, token: TOKEN, symbol: 'DXGT', decimals: 18,
    });
    // The minimum goes into the call itself.
    const tx = buildBlockTx(b, { ...c, quotes: { [m.arg]: m.minimum } });
    expect(decodeFunctionData({ abi: parseAbi([b.abi]), data: tx.data }).args[1]).toBe(990_000n * 10n ** 18n);
  });

  it('SAE: quoteBuy(token, amount) and the token is the creator\'s param (no lookup)', async () => {
    const b = get('sae.launchpad.buy');
    const client = fakeClient((to, data) => {
      try {
        const d = decodeFunctionData({ abi: SAE_QUOTE, data });
        expect(d.args).toEqual([TOKEN, parseEther('0.1')]);
        return encodeFunctionResult({ abi: SAE_QUOTE, functionName: 'quoteBuy', result: 5_000n });
      } catch { /* symbol / decimals */ }
      const f = decodeFunctionData({ abi: ERC20, data }).functionName;
      return f === 'symbol' ? encodeFunctionResult({ abi: ERC20, functionName: 'symbol', result: 'SDOG' }) : encodeFunctionResult({ abi: ERC20, functionName: 'decimals', result: 18 });
    });
    const [m] = await quoteBlock(client, b, ctx({ token: TOKEN }, { amount: '0.1' }));
    expect(m.minimum).toBe(4_950n);
    expect(m.symbol).toBe('SDOG');
    expect(client.calls[0].to).toBe(get('sae.launchpad.buy').target);
  });

  it('fails closed: RPC error, empty return, or a zero quote (e.g. a graduated curve) throw NO_QUOTE', async () => {
    const b = get('ammora.curve.buy');
    const c = ctx({ curve: CURVE }, { amount: '0.01' });
    await expect(quoteBlock(fakeClient(() => new Error('rpc down')), b, c)).rejects.toThrow(NO_QUOTE);
    await expect(quoteBlock(fakeClient(() => '0x'), b, c)).rejects.toThrow(NO_QUOTE);
    await expect(quoteBlock(fakeClient(curveAnswer(0n)), b, c)).rejects.toThrow(NO_QUOTE);
    await expect(quoteBlock(fakeClient(curveAnswer(50n)), b, c)).resolves.toHaveLength(1); // 49 after 1% still > 0
  });

  it('readQuoteOutput reads a nested tuple field and a single output', () => {
    const b = get('ammora.curve.buy');
    const spec = quotedArgs(b)[0].spec;
    const data = encodeFunctionResult({ abi: CURVE_QUOTE, functionName: 'quoteExactInput', result: [{ amountIn: 1n, amountOut: 42n, amountLeft: 0n, nextSqrtPrice: 1n }, 0n] });
    expect(readQuoteOutput(spec, data)).toBe(42n);
    expect(() => readQuoteOutput(spec, '0x1234')).toThrow(NO_QUOTE);
  });
});
