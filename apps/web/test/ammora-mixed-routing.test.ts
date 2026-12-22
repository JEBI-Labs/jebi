/**
 * The Ammora swap picker (`ammora.swap.buy`, runner-picked curve) when the live catalog offers
 * curves the router allows next to curves it does not allow yet (the normal state): a run counts
 * for points whichever way the picked curve was built, and the card does not claim a commission
 * (or a router spender) before the pick that the pick may not charge.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { decodeFunctionData, encodeEventTopics, encodeAbiParameters, encodeFunctionResult, getAddress, parseAbi, parseEther, type Hex } from 'viem';
import { AMMORA_CURVES, AMMORA_LIVE_CURVES, JEBI_ROUTER_V2_ABI, PARTNER_ADDRESSES, cardIdOf, setLiveOptions, type QuoteClient } from '@jebi/core';
import { toGetResponse, toPostResponse, quotePost, stageSummaries, stageTargets, isStageTarget } from '../src/lib/call-logic';
import { verifyExecution, verifyBatchExecution, type ReceiptClient } from '../src/lib/points';
import { routerLog } from './regression/fixtures';

const CREATOR = '0x1111111111111111111111111111111111111111';
const ACCT = '0x2222222222222222222222222222222222222222' as const;
const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
const OPENED = getAddress('0x000000000000000000000000000000000000c002'); // the router allows it
const FRESH = getAddress('0x000000000000000000000000000000000000c001'); // not yet
const DROPPED = getAddress('0x000000000000000000000000000000000000c0de'); // a factory curve no longer offered
const STRANGER = '0x4444444444444444444444444444444444444444';
const SWAP_SELECTOR = '0x7c3cefb4';
const TX = ('0x' + 'cd'.repeat(32)) as `0x${string}`;
const base = { shortId: 'mix12345', creator: CREATOR, title: 'Ammora swap', description: 'D', icon: 'https://x.test/i.png', template: 'chain' };
const swapCard = { ...base, params: JSON.stringify({ stages: [{ blockId: 'ammora.swap.buy', params: {} }] }) };
const dojang = { verified: true, source: 'upbit' as const };
const mixed = () => setLiveOptions(AMMORA_LIVE_CURVES, [
  { value: FRESH, label: 'Fresh (FRSH)', routed: false },
  { value: OPENED, label: 'Opened (OPN)', routed: true },
  { value: DROPPED, label: '', retired: true, routed: false },
]);
const quotes = (token: string) => [{ arg: 'minimumAmountOut', expected: 100n, minimum: 99n, slippageBps: 100, token: token as `0x${string}`, symbol: 'T', decimals: 18 }];
const post = (curve: string) => toPostResponse(swapCard, { stage: '0', curve, amount: '0.01' }, ACCT, {
  baseUrl: 'https://jebi.test', stampSchemaUid: ('0x' + '1'.repeat(64)) as `0x${string}`, now: 1000n, demoAttestations: {}, router: ROUTER, quotes: quotes(curve),
});

function client(receipt: unknown, tx?: unknown): ReceiptClient {
  return {
    getTransactionReceipt: vi.fn(async () => ({ blockHash: `0x${'b1'.repeat(32)}`, ...(receipt as object) }) as Awaited<ReturnType<ReceiptClient['getTransactionReceipt']>>),
    getTransaction: vi.fn(async () => tx as Awaited<ReturnType<ReceiptClient['getTransaction']>>),
    getBlock: vi.fn(async () => ({ timestamp: 0n })),
  };
}
const tokenEv = (target: string, over: Record<string, unknown> = {}) => routerLog(ROUTER.address, 'TokenCallRouted', {
  sender: ACCT, target, creator: CREATOR, cardId: cardIdOf('mix12345'), selector: SWAP_SELECTOR, tokenIn: PARTNER_ADDRESSES.weth,
  spent: 10n, fee: 1n, creatorCut: 0n, ethSpent: 0n, ethFee: 0n, ...over,
});
const TRANSFER = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);
/** The WETH the curve pulls from the runner on a direct buy. */
const wethPull = (from: string, to: string, value = 10n) => ({
  address: PARTNER_ADDRESSES.weth,
  topics: encodeEventTopics({ abi: TRANSFER, eventName: 'Transfer', args: { from: from as `0x${string}`, to: to as `0x${string}` } }),
  data: encodeAbiParameters([{ type: 'uint256' }], [value]),
});

afterEach(() => setLiveOptions(AMMORA_LIVE_CURVES, []));

describe('points: a swap picker run verifies whichever way the pick was built', () => {
  it('single: routed (router event on an offered routed curve)', async () => {
    mixed();
    expect(post(OPENED).transaction.to).toBe(ROUTER.address);
    const res = await verifyExecution({ blink: swapCard, txHash: TX, router: ROUTER, clientFor: () => client({ status: 'success', from: ACCT, to: ROUTER.address, logs: [tokenEv(OPENED)] }) });
    expect(res).toMatchObject({ stage: 0, routed: true, executor: ACCT.toLowerCase() });
  });

  it('single: direct (the built call to an unrouted curve, or a dropped one picked earlier)', async () => {
    mixed();
    for (const c of [FRESH, DROPPED]) {
      const tx = post(c).transaction;
      expect(tx.to.toLowerCase()).toBe(c.toLowerCase());
      const res = await verifyExecution({
        blink: swapCard, txHash: TX, router: ROUTER,
        clientFor: () => client({ status: 'success', from: ACCT, to: c, logs: [] }, { from: ACCT, input: tx.data, value: 0n }),
      });
      expect(res).toMatchObject({ stage: 0, routed: false });
    }
  });

  it('single: still strict (another card, another account, a target outside the list, another selector, nothing spent)', async () => {
    mixed();
    const bad = [
      tokenEv(OPENED, { cardId: cardIdOf('other') }), tokenEv(OPENED, { sender: STRANGER }), tokenEv(STRANGER),
      tokenEv(OPENED, { selector: '0x12345678' }), tokenEv(OPENED, { spent: 0n }),
    ];
    for (const ev of bad) {
      await expect(verifyExecution({ blink: swapCard, txHash: TX, router: ROUTER, clientFor: () => client({ status: 'success', from: ACCT, to: ROUTER.address, logs: [ev] }) })).rejects.toThrow();
    }
    await expect(verifyExecution({
      blink: swapCard, txHash: TX, router: ROUTER,
      clientFor: () => client({ status: 'success', from: ACCT, to: STRANGER, logs: [] }, { from: ACCT, input: post(FRESH).transaction.data, value: 0n }),
    })).rejects.toThrow('does not match');
  });

  it('batch: routed and direct both credit; one log never evidences two stages', async () => {
    mixed();
    const self = (logs: unknown[]) => client({ status: 'success', from: ACCT, to: ACCT, logs });
    const routed = await verifyBatchExecution({ blink: swapCard, txHash: TX, stages: [0], router: ROUTER, clientFor: () => self([tokenEv(OPENED)]) });
    expect(routed.stages).toEqual([{ stage: 0, credited: true }]);
    const direct = await verifyBatchExecution({ blink: swapCard, txHash: TX, stages: [0], router: ROUTER, clientFor: () => self([wethPull(ACCT, FRESH)]) });
    expect(direct.stages).toEqual([{ stage: 0, credited: true }]);
    // Not evidence: WETH pulled from someone else, or by an address outside the list, or nothing.
    for (const l of [wethPull(STRANGER, FRESH), wethPull(ACCT, STRANGER), wethPull(ACCT, FRESH, 0n)]) {
      await expect(verifyBatchExecution({ blink: swapCard, txHash: TX, stages: [0], router: ROUTER, clientFor: () => self([l]) })).rejects.toThrow('no claimed stage');
    }
    const two = { ...swapCard, params: JSON.stringify({ stages: [{ blockId: 'ammora.swap.buy', params: {} }, { blockId: 'ammora.swap.buy', params: {} }] }) };
    const once = await verifyBatchExecution({ blink: two, txHash: TX, stages: [0, 1], router: ROUTER, clientFor: () => self([tokenEv(OPENED)]) });
    expect(once.stages.filter((s) => s.credited)).toHaveLength(1);
  });

  it('a creator-picked Ammora curve (fixed target) is not loosened: one way only, no WETH-pull evidence', async () => {
    const card = (curve: string) => ({ ...base, params: JSON.stringify({ stages: [{ blockId: 'ammora.curve.buy', params: { curve } }] }) });
    mixed();
    expect(stageTargets(card(FRESH), { router: ROUTER })[0].eitherWay).toBeUndefined();
    expect(stageTargets(card(OPENED), { router: ROUTER })[0]).toMatchObject({ routed: true, target: OPENED.toLowerCase() });
    const self = (logs: unknown[]) => client({ status: 'success', from: ACCT, to: ACCT, logs });
    await expect(verifyBatchExecution({ blink: card(FRESH), txHash: TX, stages: [0], router: ROUTER, clientFor: () => self([wethPull(ACCT, FRESH)]) })).rejects.toThrow('no claimed stage');
  });

  it('the stage list for points is never in an API response', () => {
    mixed();
    const json = JSON.stringify(toGetResponse(swapCard, { baseUrl: 'https://jebi.test', dojang, stage: 0, router: ROUTER }));
    expect(json).not.toContain(DROPPED.slice(2).toLowerCase());
    expect(json).not.toContain('anyOf');
  });

  it('fixed-target stages are as strict as before: no router event, no credit', async () => {
    const wrap = { ...base, params: JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {} }] }) };
    await expect(verifyExecution({ blink: wrap, txHash: TX, router: ROUTER, clientFor: () => client({ status: 'success', from: ACCT, to: ROUTER.address, logs: [tokenEv(OPENED)] }) })).rejects.toThrow();
  });

  it('the accepted curves are a set; the stage still names them all', () => {
    mixed();
    const t = stageTargets(swapCard, { router: ROUTER })[0];
    for (const c of [FRESH, OPENED, DROPPED, AMMORA_CURVES[0].value]) expect(isStageTarget(t, c.toLowerCase())).toBe(true);
    expect(isStageTarget(t, STRANGER)).toBe(false);
  });
});

describe('the card before the pick, mixed catalog', () => {
  it('GET and summary do not promise a commission or a router spender, and do not deny one either', () => {
    mixed();
    const res = toGetResponse(swapCard, { baseUrl: 'https://jebi.test', dojang, stage: 0, router: ROUTER });
    const s = stageSummaries(swapCard, { router: ROUTER })[0];
    expect(res.commission).toBeUndefined();
    expect(res.commissionOnSome).toEqual({ bps: 100, router: ROUTER.address, token: PARTNER_ADDRESSES.weth, symbol: 'WETH', inclusive: true });
    // The same fee mode a routed pick is then built with (included), and none for an unrouted pick.
    expect(post(OPENED).commission).toMatchObject({ bps: 100, inclusive: res.commissionOnSome!.inclusive });
    expect(post(FRESH).commission).toBeUndefined();
    expect(s.routed).toBe(false);
    expect(s.spenders).toBeUndefined();
    expect(s.target).toBeUndefined();
    expect(s.routedOnSome).toBe(true);
  });

  it('every offered curve routed: the card promises the commission and names the router, as before', () => {
    setLiveOptions(AMMORA_LIVE_CURVES, [{ value: OPENED, label: 'Opened (OPN)', routed: true }]);
    const s = stageSummaries(swapCard, { router: ROUTER })[0];
    expect(s.routed).toBe(true);
    expect(s.spenders).toEqual([ROUTER.address.toLowerCase()]);
    expect(s.routedOnSome).toBeUndefined();
    const res = toGetResponse(swapCard, { baseUrl: 'https://jebi.test', dojang, stage: 0, router: ROUTER });
    expect(res.commission).toMatchObject({ bps: 100, token: PARTNER_ADDRESSES.weth });
    expect(res.commissionOnSome).toBeUndefined();
  });

  it('no offered curve routed: no commission at all, as for a direct block', () => {
    setLiveOptions(AMMORA_LIVE_CURVES, [{ value: FRESH, label: 'Fresh (FRSH)', routed: false }]);
    const res = toGetResponse(swapCard, { baseUrl: 'https://jebi.test', dojang, stage: 0, router: ROUTER });
    expect(res.commission).toBeUndefined();
    expect(res.commissionOnSome).toBeUndefined();
    expect(stageSummaries(swapCard, { router: ROUTER })[0].routedOnSome).toBeUndefined();
  });
});

describe('fee mode follows the pick, not the rest of the list', () => {
  const CURVE_QUOTE = parseAbi(['function quoteExactInput(uint256 includedAmountIn, bool baseForQuote) view returns ((uint256 amountIn, uint256 amountOut, uint256 amountLeft, uint128 nextSqrtPrice) result, uint256 fee)']);
  const META = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function baseToken() view returns (address)']);
  const SWAP = parseAbi(['function swapExactInputWithReferral(uint256 includedAmountIn, uint256 minimumAmountOut, bool baseForQuote, bool allowPartialFill, address recipient, uint256 deadline, address referrer)']);
  /** A fake GIWA RPC that records the amounts the curve is asked to quote. */
  const rpc = (): QuoteClient & { quoted: bigint[] } => {
    const quoted: bigint[] = [];
    return {
      quoted,
      async call({ data }: { to: `0x${string}`; data: Hex }) {
        try {
          const d = decodeFunctionData({ abi: CURVE_QUOTE, data });
          quoted.push(d.args[0]);
          return { data: encodeFunctionResult({ abi: CURVE_QUOTE, functionName: 'quoteExactInput', result: [{ amountIn: d.args[0], amountOut: 1000n, amountLeft: 0n, nextSqrtPrice: 1n }, 0n] }) };
        } catch { /* metadata */ }
        const f = decodeFunctionData({ abi: META, data }).functionName;
        if (f === 'baseToken') return { data: ('0x' + STRANGER.slice(2).padStart(64, '0')) as Hex };
        if (f === 'symbol') return { data: encodeFunctionResult({ abi: META, functionName: 'symbol', result: 'T' }) };
        return { data: encodeFunctionResult({ abi: META, functionName: 'decimals', result: 18 }) };
      },
    };
  };
  const NET = 9_900_990_099_009_900n; // 0.01 WETH typed, less the 1% commission (inclusive)
  const run = async (blink: typeof swapCard, query: Record<string, string>) => {
    const client = rpc();
    const q = await quotePost(blink, query, ACCT, client, { now: 1000n, router: ROUTER });
    const res = toPostResponse(blink, query, ACCT, { baseUrl: 'https://jebi.test', stampSchemaUid: ('0x' + '1'.repeat(64)) as `0x${string}`, now: 1000n, demoAttestations: {}, router: ROUTER, quotes: q });
    return { quoted: client.quoted, res };
  };
  const innerAmount = (data: Hex) => {
    const routed = decodeFunctionData({ abi: JEBI_ROUTER_V2_ABI, data });
    return decodeFunctionData({ abi: SWAP, data: routed.args[1] as Hex }).args[0];
  };

  it('a routed pick includes the commission in the typed amount, mixed or all-routed, as the creator-picked card does', async () => {
    const creatorPicked = { ...base, params: JSON.stringify({ stages: [{ blockId: 'ammora.curve.buy', params: { curve: OPENED } }] }) };
    for (const catalog of ['mixed', 'all routed'] as const) {
      if (catalog === 'mixed') mixed();
      else setLiveOptions(AMMORA_LIVE_CURVES, [{ value: OPENED, label: 'Opened (OPN)', routed: true }]);
      const picked = await run(swapCard, { curve: OPENED, amount: '0.01' });
      expect(picked.quoted, catalog).toEqual([NET]); // quoted on what the curve receives
      expect(picked.res.transaction.to).toBe(ROUTER.address);
      expect(picked.res.commission, catalog).toMatchObject({ inclusive: true, amount: NET.toString() });
      expect(BigInt(picked.res.commission!.total)).toBeLessThanOrEqual(parseEther('0.01')); // never more than typed
      expect(innerAmount(picked.res.transaction.data as Hex)).toBe(NET);
      const fixed = await run(creatorPicked, { amount: '0.01' });
      expect(fixed.quoted).toEqual(picked.quoted);
      expect(fixed.res.commission).toEqual(picked.res.commission);
    }
  });

  it('an unrouted pick: no commission, the full typed amount quoted and sent', async () => {
    mixed();
    const { quoted, res } = await run(swapCard, { curve: FRESH, amount: '0.01' });
    expect(quoted).toEqual([parseEther('0.01')]);
    expect(res.commission).toBeUndefined();
    expect(res.transaction.to.toLowerCase()).toBe(FRESH.toLowerCase());
    expect(decodeFunctionData({ abi: SWAP, data: res.transaction.data as Hex }).args[0]).toBe(parseEther('0.01'));
  });
});
