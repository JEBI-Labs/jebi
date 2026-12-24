/**
 * Token commission routing (JebiRouter.routeToken). There is one router now: JEBI_ROUTER routes ETH
 * calls and token calls alike. Tests that pass the deprecated `routerV2` prove it still takes
 * precedence for token stages; with no router at all, everything is built directly.
 */
import { describe, it, expect, vi } from 'vitest';
import { decodeFunctionData, encodeFunctionData, parseAbi, parseEther } from 'viem';
import { JEBI_ROUTER_V2_ABI, PARTNER_ADDRESSES, AMMORA_ROUTED_CURVES, cardIdOf } from '@jebi/core';
import { toGetResponse, toPostResponse, stageSummaries, stageTargets } from '../src/lib/call-logic';
import { verifyExecution, verifyBatchExecution, PointsError, type ReceiptClient } from '../src/lib/points';
import { routerLog } from './regression/fixtures';

const SAE_BUY_SELECTOR = encodeFunctionData({ abi: parseAbi(['function buy(address token, uint256 amountIn, uint256 minTokensOut) payable']), functionName: 'buy', args: ['0x0000000000000000000000000000000000000000', 0n, 0n] }).slice(0, 10);

const CREATOR = '0x1111111111111111111111111111111111111111';
const ACCT = '0x2222222222222222222222222222222222222222' as const;
const ROUTER = { address: '0x9999999999999999999999999999999999999999' as const, feeBps: 100 };
const V2 = { address: '0x752Ca93f6F5EfC7B9465322D5d167a4AEb96094b' as const, feeBps: 100 };
const SDOG = '0x9dfC7ee2Fb3c999C41AfBACDA1adc37654197EA5';
const TX = ('0x' + 'cd'.repeat(32)) as `0x${string}`;
const BASE_URL = 'https://jebi.test';
const dojang = { verified: true, source: 'upbit' as const };
const base = { shortId: 'tok12345', creator: CREATOR, title: 'T', description: 'D', icon: 'https://x.test/i.png' };
const chain = (stages: unknown[]) => ({ ...base, template: 'chain', params: JSON.stringify({ stages }) });
const postOpts = (over: Record<string, unknown> = {}) => ({ baseUrl: BASE_URL, stampSchemaUid: ('0x' + '1'.repeat(64)) as `0x${string}`, now: 1000n, demoAttestations: {}, ...over });
const APPROVE = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);
/** A quoted minimum as quotePost returns it (the live quote itself is tested in quoted-minimum.test.ts). */
const quote = (arg: string, token: string, symbol: string) =>
  [{ arg, expected: 10_000n * 10n ** 18n, minimum: 9_900n * 10n ** 18n, slippageBps: 100, token: token as `0x${string}`, symbol, decimals: 18 }];

const sae = chain([{ blockId: 'sae.teth.claim', params: {} }, { blockId: 'sae.launchpad.buy', params: { token: SDOG } }]);
const giwater = chain([{ blockId: 'giwater.earn.deposit', params: {} }]);
const ammora = (curve: string) => chain([{ blockId: 'ammora.curve.buy', params: { curve } }]);

describe('token routing — GET', () => {
  it('marks the token-routed stage and shows the commission in the token', () => {
    const res = toGetResponse(sae, { baseUrl: BASE_URL, dojang, stage: 1, routerV2: V2 });
    expect(res.stages!.map((s) => s.routed)).toEqual([false, true]);
    expect(res.commission).toEqual({ bps: 100, router: V2.address, token: PARTNER_ADDRESSES.saeTestEth, symbol: 'tETH', inclusive: true });
    // The claim stage spends nothing: no commission there.
    expect(toGetResponse(sae, { baseUrl: BASE_URL, dojang, stage: 0, routerV2: V2 }).commission).toBeUndefined();
  });

  it('the one router (JEBI_ROUTER) token-routes too; with no router the card is built directly', () => {
    const on = toGetResponse(sae, { baseUrl: BASE_URL, dojang, stage: 1, router: ROUTER });
    expect(on.commission).toEqual({ bps: 100, router: ROUTER.address, token: PARTNER_ADDRESSES.saeTestEth, symbol: 'tETH', inclusive: true });
    expect(on.stages![1]).toMatchObject({ routed: true, target: PARTNER_ADDRESSES.saeLaunchpad.toLowerCase(), spenders: [ROUTER.address] });
    const off = toGetResponse(sae, { baseUrl: BASE_URL, dojang, stage: 1 });
    expect(off.commission).toBeUndefined();
    expect(off.stages!.every((s) => !s.routed)).toBe(true);
  });

  it('Ammora: routed only on a whitelisted curve', () => {
    expect(stageSummaries(ammora(AMMORA_ROUTED_CURVES[0]), { routerV2: V2 })[0].routed).toBe(true);
    // Any other curve is not a valid card at all (web audit C-2/C-3): it never counts as routed.
    expect(stageSummaries(ammora('0x4444444444444444444444444444444444444444'), { routerV2: V2 })[0].routed).toBe(false);
  });
});

describe('token routing — POST', () => {
  it('SAE buy → routeToken with the router approval (amount + fee, at most the typed figure) and a token commission', () => {
    const res = toPostResponse(sae, { stage: '1', amount: '0.01' }, ACCT, postOpts({ routerV2: V2, router: ROUTER, quotes: quote('minTokensOut', SDOG, 'SDOG') }));
    expect(res.transaction.to).toBe(V2.address);
    expect(res.transaction.value).toBe('0');
    const d = decodeFunctionData({ abi: JEBI_ROUTER_V2_ABI, data: res.transaction.data });
    expect(d.functionName).toBe('routeToken');
    expect(d.args[0]).toBe(PARTNER_ADDRESSES.saeLaunchpad);
    // Typed 0.01 tETH is the total: the launchpad may spend 0.0099009900990099, the router pulls it + fee.
    expect(d.args.slice(2)).toEqual([PARTNER_ADDRESSES.saeTestEth, 9_900_990_099_009_900n, [SDOG], CREATOR, cardIdOf('tok12345'), 100]);
    expect(res.approvals).toHaveLength(1);
    expect(res.approvals![0].to).toBe(PARTNER_ADDRESSES.saeTestEth);
    expect(decodeFunctionData({ abi: APPROVE, data: res.approvals![0].data }).args).toEqual([V2.address, 9_999_999_999_999_999n]);
    expect(res.commission).toEqual({
      bps: 100, router: V2.address, fee: '99009900990099', amount: '9900990099009900',
      total: '9999999999999999', token: PARTNER_ADDRESSES.saeTestEth, symbol: 'tETH', decimals: 18, inclusive: true,
    });
    expect(BigInt(res.commission!.total)).toBeLessThanOrEqual(parseEther('0.01'));
    expect(res.message).toBe('Buying with 0.01 tETH on SAE. Includes a 1% JEBI commission: at most 0.000099009900990099 tETH of the 0.009999999999999999 tETH you spend (the app gets up to 0.0099009900990099 tETH). You approve the JEBI router for 0.009999999999999999 tETH instead of the app; the commission is charged only on what the app actually spends, the rest comes back. You receive at least 9,900 SDOG (quoted now, less 1% slippage).');
    expect(res.review!.summary).toMatch(/^You receive at least 9,900 SDOG \(quoted now, less 1% slippage\)\. Approve /);
  });

  it('Giwater deposit: the vault approval is replaced by the router approval', () => {
    const off = toPostResponse(giwater, { amount: '10' }, ACCT, postOpts());
    expect(off.transaction.to).toBe(PARTNER_ADDRESSES.giwaterEarnUsd);
    expect(decodeFunctionData({ abi: APPROVE, data: off.approvals![0].data }).args).toEqual([PARTNER_ADDRESSES.giwaterEarnUsd, 10_000_000n]);
    const on = toPostResponse(giwater, { amount: '10' }, ACCT, postOpts({ routerV2: V2 }));
    expect(on.transaction.to).toBe(V2.address);
    // 10 USDC typed (6 decimals): the router may pull exactly 10, the vault gets 9.90099.
    expect(decodeFunctionData({ abi: APPROVE, data: on.approvals![0].data }).args).toEqual([V2.address, 10_000_000n]);
    expect(on.commission).toMatchObject({ amount: '9900990', fee: '99010', total: '10000000', inclusive: true });
    expect(on.commission?.decimals).toBe(6);
  });

  it('a typed token amount too small to carry the commission (1 unit of USDC) is refused in plain words', () => {
    expect(() => toPostResponse(giwater, { amount: '0.000001' }, ACCT, postOpts({ routerV2: V2 }))).toThrow('too small to cover the 1% JEBI commission');
    // 2 units: 1 to the vault, 1 unit fee (rounded up), total 2.
    const two = toPostResponse(giwater, { amount: '0.000002' }, ACCT, postOpts({ routerV2: V2 }));
    expect(two.commission).toMatchObject({ amount: '1', fee: '1', total: '2' });
  });

  it('Ammora on a listed curve is token-routed; any other curve is refused', () => {
    const res = toPostResponse(ammora(AMMORA_ROUTED_CURVES[0]), { amount: '0.001' }, ACCT, postOpts({ router: ROUTER, quotes: quote('minimumAmountOut', SDOG, 'NXM') }));
    expect(res.transaction.to).toBe(ROUTER.address);
    expect(res.commission?.symbol).toBe('WETH');
    expect(() => toPostResponse(ammora('0x4444444444444444444444444444444444444444'), { amount: '0.001' }, ACCT, postOpts({ routerV2: V2, quotes: quote('minimumAmountOut', SDOG, 'NXM') })))
      .toThrow('not one of the allowed values');
  });

  it('stageTargets: token-routed stages name the V2 router', () => {
    expect(stageTargets(sae, { routerV2: V2 })).toEqual([
      { index: 0, chainId: 91342, target: PARTNER_ADDRESSES.saeTestEth.toLowerCase(), routed: false },
      { index: 1, chainId: 91342, target: PARTNER_ADDRESSES.saeLaunchpad.toLowerCase(), routed: true, router: V2.address.toLowerCase() },
    ]);
  });
});

function mockClient(receipt: unknown, tx?: unknown): ReceiptClient {
  return {
    getTransactionReceipt: vi.fn(async () => ({ blockHash: `0x${'b1'.repeat(32)}`, ...(receipt as object) }) as Awaited<ReturnType<ReceiptClient['getTransactionReceipt']>>),
    getTransaction: vi.fn(async () => tx as Awaited<ReturnType<ReceiptClient['getTransaction']>>),
    getBlock: vi.fn(async () => ({ timestamp: 0n })),
  };
}

const SAE_BUY = parseAbi(['function buy(address token, uint256 amountIn, uint256 minTokensOut) payable']);
/** routeToken(launchpad, buy(token, …), tETH, …, sweep = [token]): what the card builds for the SAE buy. */
const routeTokenInput = (cardShortId: string, target: string = PARTNER_ADDRESSES.saeLaunchpad, token: string = SDOG) =>
  encodeFunctionData({
    abi: JEBI_ROUTER_V2_ABI, functionName: 'routeToken',
    args: [
      target as `0x${string}`, encodeFunctionData({ abi: SAE_BUY, functionName: 'buy', args: [token as `0x${string}`, 10n, 1n] }),
      PARTNER_ADDRESSES.saeTestEth, 10n, [token as `0x${string}`], CREATOR, cardIdOf(cardShortId), 100,
    ],
  });
const pad = (a: string) => `0x${a.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
const word = (v: bigint) => v.toString(16).padStart(64, '0');
/** The SAE launchpad's Trade(token, trader, isBuy = true, …, tokens) and the bought token's Transfer (see points.ts). */
const saeTrade = (token: string, trader: string, tokens = 100n) => ({
  address: PARTNER_ADDRESSES.saeLaunchpad, topics: ['0x99d46e351c0f7df6082a7ea291c5780a48b20cf5f1cad750964c8098a7ee580a', pad(token), pad(trader)],
  data: `0x${word(1n)}${word(0n)}${word(10n)}${word(tokens)}${word(1n)}${word(1n)}`,
});
const transfer = (token: string, from: string, to: string, value = 100n) => ({
  address: token, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', pad(from), pad(to)], data: `0x${word(value)}`,
});

describe('token routing — points claim', () => {
  const ok = { status: 'success', from: ACCT, to: V2.address };

  const tokenEv = (shortId: string, target: string = PARTNER_ADDRESSES.saeLaunchpad, spent = 10n) => routerLog(V2.address, 'TokenCallRouted', {
    sender: ACCT, target, creator: CREATOR, cardId: cardIdOf(shortId), selector: SAE_BUY_SELECTOR, tokenIn: PARTNER_ADDRESSES.saeTestEth,
    spent, fee: 1n, creatorCut: 0n, ethSpent: 0n, ethFee: 0n,
  });
  it('accepts the router as `to` when its TokenCallRouted event binds the tx to the card (cardId, target, selector, tokenIn, spent > 0) and the routed buy is the card\'s token', async () => {
    const run = (input: `0x${string}`) => verifyExecution({
      blink: sae, txHash: TX, stage: 1, routerV2: V2, clientFor: () => mockClient({ ...ok, logs: [tokenEv('tok12345')] }, { input, to: V2.address, from: ACCT, value: 0n }),
    });
    await expect(run(routeTokenInput('tok12345'))).resolves.toMatchObject({ stage: 1, routed: true, executor: ACCT.toLowerCase() });
    // The event names no token: a buy of another launchpad token is refused on the calldata.
    await expect(run(routeTokenInput('tok12345', undefined, CREATOR))).rejects.toThrow(/sweeps other tokens/);
  });

  it('rejects a routeToken event for another card, another target, or nothing spent', async () => {
    for (const ev of [tokenEv('other'), tokenEv('tok12345', PARTNER_ADDRESSES.weth), tokenEv('tok12345', PARTNER_ADDRESSES.saeLaunchpad, 0n)]) {
      await expect(verifyExecution({ blink: sae, txHash: TX, routerV2: V2, clientFor: () => mockClient({ ...ok, logs: [ev] }) })).rejects.toThrow('no JebiRouter event');
    }
  });

  it('a tx to another router address than the configured one does not match', async () => {
    await expect(verifyExecution({
      blink: sae, txHash: TX, router: ROUTER, clientFor: () => mockClient(ok, { input: routeTokenInput('tok12345'), to: V2.address }),
    })).rejects.toBeInstanceOf(PointsError);
  });

  it('batch: a TokenCallRouted log from the router plus the launchpad buy of the card\'s token swept to the executor evidences the stage', async () => {
    const run = (logs: unknown[]) => verifyBatchExecution({ blink: sae, txHash: TX, stages: [1], routerV2: V2, clientFor: () => mockClient({ status: 'success', from: ACCT, to: ACCT, logs }) });
    const res = await run([tokenEv('tok12345'), saeTrade(SDOG, V2.address), transfer(SDOG, V2.address, ACCT)]);
    expect(res.stages).toEqual([{ stage: 1, credited: true }]);
    await expect(run([tokenEv('tok12345')])).rejects.toThrow(/no claimed stage/);
    await expect(run([tokenEv('tok12345'), saeTrade(CREATOR, V2.address), transfer(CREATOR, V2.address, ACCT)])).rejects.toThrow(/no claimed stage/);
  });
});
