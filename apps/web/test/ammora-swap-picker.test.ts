/**
 * ammora.swap.buy: the runner picks the Ammora token on the card (a closed list), then types the
 * amount. GET carries the picker; POST builds the picked curve, routed; points accept any listed curve.
 */
import { describe, it, expect } from 'vitest';
import { decodeFunctionData } from 'viem';
import { AMMORA_CURVES, AMMORA_MESSAGES, JEBI_ROUTER_V2_ABI } from '@jebi/core';
import { toGetResponse, toPostResponse, precheckPost, stageTargets, isStageTarget, stageSummaries } from '../src/lib/call-logic';

const CREATOR = '0x1111111111111111111111111111111111111111';
const ACCT = '0x2222222222222222222222222222222222222222' as const;
const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
const base = { shortId: 'swp12345', creator: CREATOR, title: 'Ammora swap', description: 'D', icon: 'https://x.test/i.png' };
const card = { ...base, template: 'chain', params: JSON.stringify({ stages: [{ blockId: 'giwa.weth.wrap', params: {} }, { blockId: 'ammora.swap.buy', params: {} }] }) };
const live = AMMORA_CURVES.filter((c) => !('retired' in c));
const DEXGATE = AMMORA_CURVES.find((c) => 'retired' in c)!.value;
const postOpts = { baseUrl: 'https://jebi.test', stampSchemaUid: ('0x' + '1'.repeat(64)) as `0x${string}`, now: 1000n, demoAttestations: {}, router: ROUTER };
const dojang = { verified: true, source: 'upbit' as const };

describe('ammora.swap.buy on a card', () => {
  it('GET: the step carries a token picker (live curves, first preselected by the card) and the amount', () => {
    const res = toGetResponse(card, { baseUrl: 'https://jebi.test', dojang, stage: 1, router: ROUTER });
    const [call] = res.links.calls;
    expect(call.href).toContain('curve={curve}');
    const [curve, amount] = call.parameters!;
    expect(curve.name).toBe('curve');
    expect(curve.options!.map((o) => o.value)).toEqual(live.map((c) => c.value));
    expect(curve.options![0].label).toBe('Oshi (OSHI) · 0xB3B3…8bfb');
    expect(amount.name).toBe('amount');
    expect(res.commission).toMatchObject({ bps: 100, router: ROUTER.address, symbol: 'WETH' });
    // The stage names its only spender (the router) even though the curve is not picked yet.
    const s = stageSummaries(card, { router: ROUTER })[1];
    expect(s.routed).toBe(true);
    expect(s.target).toBeUndefined();
    expect(s.spenders).toEqual([ROUTER.address.toLowerCase()]);
  });
  it('POST: builds routeToken to the picked curve', () => {
    const picked = live[4].value;
    const quotes = [{ arg: 'minimumAmountOut', expected: 100n, minimum: 99n, slippageBps: 100, token: picked as `0x${string}`, symbol: 'T', decimals: 18 }];
    const res = toPostResponse(card, { stage: '1', curve: picked, amount: '0.01' }, ACCT, { ...postOpts, quotes });
    expect(res.transaction.to).toBe(ROUTER.address);
    const { args } = decodeFunctionData({ abi: JEBI_ROUTER_V2_ABI, data: res.transaction.data });
    expect(String(args![0]).toLowerCase()).toBe(picked.toLowerCase());
  });
  it('POST: an address that is not listed is refused', () => {
    expect(() => toPostResponse(card, { stage: '1', curve: CREATOR, amount: '0.01' }, ACCT, postOpts)).toThrow('not one of the allowed values');
  });
  it('pre-check: reads the picked curve; a graduated pick gets the plain message', async () => {
    const calls: string[] = [];
    const client = { async readContract({ address }: { address: string }) { calls.push(address); return address === DEXGATE ? 2 : 1; } };
    await expect(precheckPost(card, { stage: '1', curve: live[0].value }, ACCT, client as never)).resolves.toBeUndefined();
    await expect(precheckPost(card, { stage: '1', curve: DEXGATE }, ACCT, client as never)).rejects.toThrow(AMMORA_MESSAGES.curveLeft);
    expect(calls).toEqual([live[0].value, DEXGATE]);
  });
  it('points: any listed curve counts as the stage target, nothing else', () => {
    const t = stageTargets(card, { router: ROUTER })[1];
    expect(t.target).toBe('');
    expect(isStageTarget(t, live[2].value.toLowerCase())).toBe(true);
    expect(isStageTarget(t, CREATOR)).toBe(false);
  });
});
