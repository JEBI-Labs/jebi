/**
 * REGRESSION — the Pabal blocks: PUSD claim, one buy block per listed agent on CurveMarketV5, and
 * Pabal Race enter / spur. Every agent buy calls the same market function, `buy(agentId, …)`, so
 * the router's TokenCallRouted (market, buy, PUSD) cannot tell agents apart: points must check the
 * calldata too, routed (the `data` inside routeToken, and its sweep) as well as direct, and in a
 * batch the market's Trade for the card's agent plus the agent token reaching the executor. A run
 * on another agent, with another token swept, or a sell, never counts for the card.
 */
import { describe, it, expect } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionData, parseAbi, parseAbiParameters, parseEther, type Hex } from 'viem';
import { PABAL_AGENTS, PABAL_MESSAGES, PARTNER_ADDRESSES, cardIdOf, type PrecheckClient, type QuotedMinimum } from '@jebi/core';
import { verifyExecution, verifyBatchExecution, PointsError, type ReceiptClient } from '../../src/lib/points';
import { CallError, precheckPost, stageTargets, toGetResponse, toPostResponse } from '../../src/lib/call-logic';
import { routerLog } from './fixtures';

const CREATOR = '0x1111111111111111111111111111111111111111';
const USER = '0x2222222222222222222222222222222222222222' as const;
const OTHER = '0x5555555555555555555555555555555555555555' as const;
const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
const R = ROUTER.address.toLowerCase();
const TX = `0x${'ab'.repeat(32)}`;
const CREATED = new Date('2026-12-03T00:00:00Z');
const AFTER = BigInt(Math.floor(CREATED.getTime() / 1000) + 3600);
const MARKET = PARTNER_ADDRESSES.pabalCurveMarket;
const PUSD = PARTNER_ADDRESSES.pabalPusd;
const RACE = PARTNER_ADDRESSES.pabalRace;
const [IBN, HBLMP] = PABAL_AGENTS;
const BUY_SELECTOR = '0x40993b26';
const SELL_SELECTOR = '0xd3c9727c'; // CurveMarketV5.sell(uint256,uint256,uint256)
const MARKET_ABI = parseAbi([
  'function buy(uint256 agentId, uint256 quoteIn, uint256 minTokensOut) returns (uint256 tokensOut)',
  'function sell(uint256 agentId, uint256 tokenIn, uint256 minQuoteOut) returns (uint256 quoteOut)',
  'event Trade(uint256 indexed agentId, address indexed trader, bool isBuy, uint256 tokenAmount, uint256 quoteAmount, uint256 soldAfter, uint256 realQuoteAfter)',
]);
const ROUTE_TOKEN = parseAbi(['function routeToken(address target, bytes data, address tokenIn, uint256 amountIn, address[] sweep, address creator, bytes32 cardId, uint16 maxFeeBps) payable returns (bytes)']);
const APPROVE = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);
const ERC20 = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);
const PUSD_ABI = parseAbi(['function claim()', 'event FaucetClaimed(address indexed account, uint256 amount)']);
const RACE_ABI = parseAbi([
  'function enter(string name, uint8 coat)', 'function spur()',
  'event Entered(address indexed owner, string name, uint8 coat)', 'event Spur(address indexed owner, uint64 indexed round, uint64 spursInRound)',
]);
const postOpts = (over: Record<string, unknown> = {}) => ({ baseUrl: 'https://j.test', stampSchemaUid: `0x${'1'.repeat(64)}` as const, demoAttestations: {}, now: 1000n, ...over });
const quote = (token: string): QuotedMinimum[] => [{ arg: 'minTokensOut', expected: 1000n * 10n ** 18n, minimum: 990n * 10n ** 18n, slippageBps: 100, token: token as Hex, symbol: 'IBN', decimals: 18 }];

const card = (stages: Array<{ blockId: string; params?: Record<string, string> }>, shortId = 'pabal001') => ({
  shortId, template: 'chain', creator: CREATOR, title: 't', description: 'd', icon: 'https://j.test/card-icon.png',
  params: JSON.stringify({ stages: stages.map((s) => ({ params: {}, ...s })) }), createdAt: CREATED,
});
const ibnCard = card([{ blockId: 'pabal.agent.buy-ibn' }]);

type Log = { address: string; topics: string[]; data: string };
const client = (r: { from: string; to: string | null; input?: Hex; value?: bigint; logs?: Log[] }): ReceiptClient => ({
  getTransactionReceipt: async () => ({ status: 'success', from: r.from, to: r.to, blockHash: `0x${'b1'.repeat(32)}`, logs: r.logs ?? [] }),
  getTransaction: async () => ({ input: r.input ?? '0x', to: r.to, from: r.from, value: r.value ?? 0n }),
  getBlock: async () => ({ timestamp: AFTER }),
});
const log = (address: string, abi: readonly unknown[], eventName: string, args: Record<string, unknown>): Log => {
  const ev = (abi as Array<{ type: string; name: string; inputs: Array<{ name: string; type: string; indexed?: boolean }> }>).find((x) => x.type === 'event' && x.name === eventName)!;
  const plain = ev.inputs.filter((i) => !i.indexed);
  return {
    address,
    topics: encodeEventTopics({ abi, eventName, args } as never) as string[],
    data: encodeAbiParameters(parseAbiParameters(plain.map((i) => i.type).join(', ')), plain.map((i) => args[i.name]) as never),
  };
};

const buy = (agentId: string | bigint, quoteIn = parseEther('4.95'), min = 1n) => encodeFunctionData({ abi: MARKET_ABI, functionName: 'buy', args: [BigInt(agentId), quoteIn, min] });
const sell = (agentId: string) => encodeFunctionData({ abi: MARKET_ABI, functionName: 'sell', args: [BigInt(agentId), 1n, 1n] });
const routeToken = (data: Hex, o: { target?: string; tokenIn?: string; sweep?: string[]; shortId?: string } = {}) => encodeFunctionData({
  abi: ROUTE_TOKEN, functionName: 'routeToken',
  args: [(o.target ?? MARKET) as Hex, data, (o.tokenIn ?? PUSD) as Hex, parseEther('4.95'), (o.sweep ?? [IBN.token]) as Hex[], CREATOR, cardIdOf(o.shortId ?? 'pabal001'), 100],
});
const tokenEv = (over: Record<string, unknown> = {}, shortId = 'pabal001') => routerLog(ROUTER.address, 'TokenCallRouted', {
  sender: USER, target: MARKET, creator: CREATOR, cardId: cardIdOf(shortId), selector: BUY_SELECTOR, tokenIn: PUSD,
  spent: parseEther('4.95'), fee: parseEther('0.0495'), creatorCut: 1n, ethSpent: 0n, ethFee: 0n, ...over,
}) as Log;
const trade = (agentId: string, trader: string, isBuy = true, tokens = 100n) => log(MARKET, MARKET_ABI, 'Trade', { agentId: BigInt(agentId), trader, isBuy, tokenAmount: tokens, quoteAmount: 5n, soldAfter: 1n, realQuoteAfter: 1n });
const transfer = (token: string, from: string, to: string, value = 100n) => log(token, ERC20, 'Transfer', { from, to, value });

describe('REGRESSION Pabal: build', () => {
  it('a buy is built direct on the market (no approval: PUSD trusts it) or through routeToken with PUSD in and the agent token swept', () => {
    const off = toPostResponse(ibnCard, { amount: '5' }, USER, postOpts({ quotes: quote(IBN.token) }));
    expect(off.transaction.to).toBe(MARKET);
    expect(off.approvals ?? []).toEqual([]);
    expect(decodeFunctionData({ abi: MARKET_ABI, data: off.transaction.data as Hex }).args).toEqual([261n, parseEther('5'), 990n * 10n ** 18n]);
    const on = toPostResponse(ibnCard, { amount: '5' }, USER, postOpts({ router: ROUTER, quotes: quote(IBN.token) }));
    expect(on.transaction.to).toBe(ROUTER.address);
    const rt = decodeFunctionData({ abi: ROUTE_TOKEN, data: on.transaction.data as Hex }).args;
    expect([rt[0], rt[2], rt[4]]).toEqual([MARKET, PUSD, [IBN.token]]);
    const inner = decodeFunctionData({ abi: MARKET_ABI, data: rt[1] }).args;
    expect(inner[0]).toBe(261n);
    expect(inner[1]).toBe(rt[3]); // the market gets the typed amount less the commission
    expect(decodeFunctionData({ abi: APPROVE, data: on.approvals![0].data as Hex }).args).toEqual([ROUTER.address, parseEther('5')]);
    expect(on.commission).toMatchObject({ symbol: 'PUSD', decimals: 18, total: parseEther('5').toString(), inclusive: true });
    expect(on.message).toMatch(/^Buying IBN with 5 PUSD on Pabal/);
    expect(stageTargets(ibnCard, { router: ROUTER })).toEqual([{ index: 0, chainId: 91342, target: MARKET.toLowerCase(), routed: true, router: R }]);
  });

  it('claim, enter and spur stay direct with a router configured; the horse name is checked in bytes', () => {
    const c = card([{ blockId: 'pabal.pusd.claim' }, { blockId: 'pabalrace.horse.enter', params: { coat: '3' } }, { blockId: 'pabalrace.horse.spur' }]);
    const opts = postOpts({ router: ROUTER });
    expect(toPostResponse(c, { stage: '0' }, USER, opts).transaction).toMatchObject({ to: PUSD, data: '0x4e71d92d' });
    const enter = toPostResponse(c, { stage: '1', name: '파발마' }, USER, opts);
    expect(enter.transaction.to).toBe(RACE);
    expect(decodeFunctionData({ abi: RACE_ABI, data: enter.transaction.data as Hex }).args).toEqual(['파발마', 3]);
    expect(toPostResponse(c, { stage: '2' }, USER, opts).transaction).toMatchObject({ to: RACE, data: '0x1272dc25' });
    expect(() => toPostResponse(c, { stage: '1', name: '파발마의질주다' }, USER, opts)).toThrow(/21 bytes\. Use up to 20 bytes/);
    expect(stageTargets(c, { router: ROUTER }).map((t) => t.routed)).toEqual([false, false, false]);
    // The card tells the runner the byte rule before anything is sent.
    const meta = toGetResponse(c, { baseUrl: 'https://j.test', dojang: { verified: false, source: null }, stage: 1, router: ROUTER });
    const name = meta.links.calls[0].parameters!.find((p) => p.name === 'name');
    expect(name).toMatchObject({ maxBytes: 20, maxLength: 20, hint: 'Use up to 20 bytes: a Latin letter, number or space is 1 byte, a Korean character 3.' });
  });

  it('pre-check: a graduating curve, a claimed faucet and an existing horse answer 409 with words', async () => {
    const reader = (values: Record<string, unknown>): PrecheckClient => ({ readContract: async ({ functionName }) => values[functionName] });
    const curve = (status: number) => [IBN.token, 0n, 0n, 0n, CREATOR, 5000, status, 0n, 0n, CREATOR];
    await expect(precheckPost(ibnCard, { amount: '5' }, USER, reader({ curves: curve(0) }))).resolves.toBeUndefined();
    await expect(precheckPost(ibnCard, { amount: '5' }, USER, reader({ curves: curve(1) }))).rejects.toMatchObject({ status: 409, message: PABAL_MESSAGES.curveLeft });
    const c = card([{ blockId: 'pabal.pusd.claim' }, { blockId: 'pabalrace.horse.enter', params: { coat: '0' } }, { blockId: 'pabalrace.horse.spur' }]);
    await expect(precheckPost(c, { stage: '0' }, USER, reader({ faucetPaused: false, nextClaimAt: 2n ** 40n }))).rejects.toBeInstanceOf(CallError);
    await expect(precheckPost(c, { stage: '1' }, USER, reader({ horseOf: [true] }))).rejects.toMatchObject({ status: 409, message: PABAL_MESSAGES.horseExists });
    await expect(precheckPost(c, { stage: '2' }, USER, reader({}))).resolves.toBeUndefined(); // spur: no pre-check
  });
});

describe('REGRESSION Pabal: points for an agent buy', () => {
  const runRouted = (input: Hex, logs: Log[] = [tokenEv()], blink = ibnCard) =>
    verifyExecution({ blink, txHash: TX, router: ROUTER, clientFor: () => client({ from: USER, to: ROUTER.address, input, logs }) });

  it('routed: the router event AND the forwarded calldata must be this card\'s agent, PUSD in, this agent\'s token swept', async () => {
    await expect(runRouted(routeToken(buy(IBN.agentId)))).resolves.toMatchObject({ routed: true, executor: USER.toLowerCase(), stage: 0, free: false });
    // A run on another agent: same router event (market, buy, PUSD) — refused by the calldata.
    await expect(runRouted(routeToken(buy(HBLMP.agentId), { sweep: [HBLMP.token] }))).rejects.toThrow(/does not match the card|sweeps other tokens/);
    await expect(runRouted(routeToken(buy(HBLMP.agentId)))).rejects.toThrow(/agentId does not match the card/);
    // The wrong agent token swept (the bought tokens would stay on the router).
    await expect(runRouted(routeToken(buy(IBN.agentId), { sweep: [HBLMP.token] }))).rejects.toThrow(/sweeps other tokens/);
    await expect(runRouted(routeToken(buy(IBN.agentId), { sweep: [] }))).rejects.toThrow(/sweeps other tokens/);
    await expect(runRouted(routeToken(buy(IBN.agentId), { sweep: [IBN.token, HBLMP.token] }))).rejects.toThrow(/sweeps other tokens/);
    // A sell: neither the event selector nor the calldata may be anything but buy.
    await expect(runRouted(routeToken(sell(IBN.agentId)), [tokenEv({ selector: SELL_SELECTOR })])).rejects.toThrow(/no JebiRouter event/);
    await expect(runRouted(routeToken(sell(IBN.agentId)))).rejects.toThrow(/function called/);
    // Another token in, another target, a zero minimum, another card.
    await expect(runRouted(routeToken(buy(IBN.agentId), { tokenIn: PARTNER_ADDRESSES.weth }))).rejects.toThrow(/spends another token/);
    await expect(runRouted(routeToken(buy(IBN.agentId)), [tokenEv({ tokenIn: PARTNER_ADDRESSES.weth })])).rejects.toThrow(/no JebiRouter event/);
    await expect(runRouted(routeToken(buy(IBN.agentId), { target: RACE }))).rejects.toThrow(/another contract/);
    await expect(runRouted(routeToken(buy(IBN.agentId, parseEther('1'), 0n)))).rejects.toThrow(/minTokensOut must be positive/);
    await expect(runRouted(routeToken(buy(IBN.agentId)), [tokenEv({}, 'other001')])).rejects.toThrow(/no JebiRouter event/);
    await expect(runRouted(routeToken(buy(IBN.agentId)), [tokenEv({ spent: 0n })])).rejects.toThrow(/no JebiRouter event/);
    // The same run does not count for the other agent's card.
    const hblmpCard = card([{ blockId: 'pabal.agent.buy-hblmp' }]);
    await expect(runRouted(routeToken(buy(IBN.agentId)), [tokenEv()], hblmpCard)).rejects.toThrow(PointsError);
  });

  it('direct: buy(this agent, amount > 0, minimum > 0) sent to the market', async () => {
    for (const router of [undefined, ROUTER]) {
      const run = (input: Hex, to: string = MARKET) => verifyExecution({ blink: ibnCard, txHash: TX, router, clientFor: () => client({ from: USER, to, input }) });
      await expect(run(buy(IBN.agentId))).resolves.toMatchObject({ routed: false, executor: USER.toLowerCase(), free: false });
      await expect(run(buy(HBLMP.agentId))).rejects.toThrow(/agentId does not match the card/);
      await expect(run(sell(IBN.agentId))).rejects.toThrow(/function called/);
      await expect(run(buy(IBN.agentId, 0n))).rejects.toThrow(/must be positive/);
      await expect(run(buy(IBN.agentId, 1n, 0n))).rejects.toThrow(/must be positive/);
      await expect(run(buy(IBN.agentId), RACE)).rejects.toThrow('transaction does not match this card');
    }
  });

  it('batch, routed: the router event plus the market Trade for this agent (trader = router) and the agent token swept to the executor', async () => {
    const run = (logs: Log[], blink = ibnCard) => verifyBatchExecution({ blink, txHash: TX, stages: [0], router: ROUTER, clientFor: () => client({ from: USER, to: USER, logs }) });
    const good = [tokenEv(), trade(IBN.agentId, ROUTER.address), transfer(IBN.token, ROUTER.address, USER)];
    expect((await run(good)).stages).toEqual([{ stage: 0, credited: true }]);
    await expect(run([tokenEv()])).rejects.toThrow(/no claimed stage/); // the router event alone
    await expect(run([tokenEv(), trade(HBLMP.agentId, ROUTER.address), transfer(IBN.token, ROUTER.address, USER)])).rejects.toThrow(/no claimed stage/); // another agent
    await expect(run([tokenEv(), trade(IBN.agentId, ROUTER.address), transfer(HBLMP.token, ROUTER.address, USER)])).rejects.toThrow(/no claimed stage/); // another token
    await expect(run([tokenEv(), trade(IBN.agentId, ROUTER.address, false), transfer(IBN.token, ROUTER.address, USER)])).rejects.toThrow(/no claimed stage/); // a sell
    await expect(run([tokenEv(), trade(IBN.agentId, ROUTER.address, true, 10n), transfer(IBN.token, ROUTER.address, USER, 100n)])).rejects.toThrow(/no claimed stage/); // more than bought
    await expect(run([tokenEv(), trade(IBN.agentId, ROUTER.address), transfer(IBN.token, ROUTER.address, OTHER)])).rejects.toThrow(/no claimed stage/); // paid to someone else
    await expect(run(good, card([{ blockId: 'pabal.agent.buy-hblmp' }]))).rejects.toThrow(/no claimed stage/);
  });

  it('batch, direct (no router): the market Trade by the executor and the token from the market to the executor', async () => {
    const run = (logs: Log[]) => verifyBatchExecution({ blink: ibnCard, txHash: TX, stages: [0], clientFor: () => client({ from: USER, to: USER, logs }) });
    expect((await run([trade(IBN.agentId, USER), transfer(IBN.token, MARKET, USER)])).stages).toEqual([{ stage: 0, credited: true }]);
    await expect(run([trade(HBLMP.agentId, USER), transfer(IBN.token, MARKET, USER)])).rejects.toThrow(/no claimed stage/);
    await expect(run([trade(IBN.agentId, OTHER), transfer(IBN.token, MARKET, USER)])).rejects.toThrow(/no claimed stage/);
  });
});

describe('REGRESSION Pabal: points for claim, enter and spur (direct only)', () => {
  const c = card([{ blockId: 'pabal.pusd.claim' }, { blockId: 'pabalrace.horse.enter', params: { coat: '2' } }, { blockId: 'pabalrace.horse.spur' }], 'race0001');
  const enter = (name: string, coat: number) => encodeFunctionData({ abi: RACE_ABI, functionName: 'enter', args: [name, coat] });

  it('direct runs are re-derived like every direct block (selector, the card\'s coat); none is routed', async () => {
    for (const router of [undefined, ROUTER]) {
      const run = (stage: number, to: string, input: Hex) => verifyExecution({ blink: c, txHash: TX, stage, router, clientFor: () => client({ from: USER, to, input }) });
      await expect(run(0, PUSD, '0x4e71d92d')).resolves.toMatchObject({ stage: 0, routed: false, free: true });
      await expect(run(1, RACE, enter('Any name', 2))).resolves.toMatchObject({ stage: 1, routed: false, free: true });
      await expect(run(1, RACE, enter('Any name', 1))).rejects.toThrow(/coat does not match the card/);
      await expect(run(2, RACE, '0x1272dc25')).resolves.toMatchObject({ stage: 2, free: true });
      await expect(run(2, RACE, enter('x', 2))).rejects.toThrow(/function called/);
      await expect(run(0, PUSD, '0x12345678')).rejects.toThrow(/function called/);
    }
  });

  it('in a batch each needs its own event for the executor: FaucetClaimed, Entered with the card\'s coat, Spur', async () => {
    const run = (logs: Log[], stages = [0, 1, 2]) => verifyBatchExecution({ blink: c, txHash: TX, stages, clientFor: () => client({ from: USER, to: USER, logs }) });
    const claimed = (a: string, amount = 10n * 10n ** 18n) => log(PUSD, PUSD_ABI, 'FaucetClaimed', { account: a, amount });
    const entered = (a: string, coat: number) => log(RACE, RACE_ABI, 'Entered', { owner: a, name: '파발', coat });
    const spurred = (a: string) => log(RACE, RACE_ABI, 'Spur', { owner: a, round: 7n, spursInRound: 1n });
    const all = await run([claimed(USER), entered(USER, 2), spurred(USER)]);
    expect(all.stages).toEqual([{ stage: 0, credited: true }, { stage: 1, credited: true }, { stage: 2, credited: true }]);
    expect(all.free).toBe(true);
    const wrong = await run([claimed(OTHER), entered(USER, 1), spurred(USER)]);
    expect(wrong.stages.map((s) => s.credited)).toEqual([false, false, true]);
    await expect(run([claimed(USER, 0n)], [0])).rejects.toThrow(/no claimed stage/);
    await expect(run([{ ...spurred(USER), address: PUSD }], [2])).rejects.toThrow(/no claimed stage/); // a look-alike emitter
  });
});
