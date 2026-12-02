/**
 * The Ammora swap picker (`ammora.swap.buy`, runner-picked curve) when the live catalog offers
 * curves the router allows next to curves it does not allow yet (the normal state): a run counts
 * for points whichever way the picked curve was built, and the card does not claim a commission
 * (or a router spender) before the pick that the pick may not charge.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { encodeEventTopics, encodeAbiParameters, getAddress, parseAbi } from 'viem';
import { AMMORA_CURVES, AMMORA_LIVE_CURVES, PARTNER_ADDRESSES, cardIdOf, setLiveOptions } from '@jebi/core';
import { toGetResponse, toPostResponse, stageSummaries, stageTargets, isStageTarget } from '../src/lib/call-logic';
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
    getTransactionReceipt: vi.fn(async () => receipt as Awaited<ReturnType<ReceiptClient['getTransactionReceipt']>>),
    getTransaction: vi.fn(async () => tx as Awaited<ReturnType<ReceiptClient['getTransaction']>>),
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
    expect(res.commissionOnSome).toEqual({ bps: 100, router: ROUTER.address, token: PARTNER_ADDRESSES.weth, symbol: 'WETH', inclusive: false });
    // The same fee mode a routed pick is then built with (added on top), and none for an unrouted pick.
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
