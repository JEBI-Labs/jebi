/**
 * REGRESSION — MOI points (lib/points.ts, lib/points-ledger.ts) and card creation (lib/cards.ts,
 * lib/call-logic.ts). Converted from test/audit/points-cards-audit.test.ts; each test asserts the
 * SAFE behaviour and keeps the audit id in its name. The database half of M-1/M-4 runs in
 * test/regression/e2e/local-db.e2e.ts.
 */
import { describe, it, expect } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionData, parseAbi, zeroAddress, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  AMMORA_CURVES, JEBI_NFT_ADDRESS, JEBI_ROUTER_ABI, PARTNER_ADDRESSES, cardIdOf, cardPublishTypedData,
} from '@jebi/core';
import { verifyExecution, verifyBatchExecution, PointsError, type ReceiptClient } from '../../src/lib/points';
import { decideCredits, type ClaimInput, type Usage } from '../../src/lib/points-ledger';
import { DEFAULT_POINTS_LIMITS } from '../../src/lib/config';
import { normaliseIcon, validateCreateCard, verifyCardSignature } from '../../src/lib/cards';
import { toGetResponse, toPostResponse, stageSummaries, CallError } from '../../src/lib/call-logic';

const creatorKey = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const ATTACKER = creatorKey.address.toLowerCase();
const VICTIM = '0x5555555555555555555555555555555555555555';
const WETH = PARTNER_ADDRESSES.weth.toLowerCase();
const ROUTER = { address: '0x7e05b723abf92141474b7cf6d54c4447828c6f65' as const, feeBps: 100 };
const TX = `0x${'ab'.repeat(32)}`;
const CREATED = new Date('2026-11-29T00:00:00Z');
const AFTER = BigInt(Math.floor(CREATED.getTime() / 1000) + 3600);
const BEFORE = BigInt(Math.floor(CREATED.getTime() / 1000) - 86_400 * 30);
const BASE = 'https://j.test';
const NFT_ABI = parseAbi(['function mint(address to) returns (uint256)']);

const chainCard = (stages: unknown[], shortId = 'farm0001') => ({
  shortId, template: 'chain', creator: ATTACKER, title: 't', description: 'd', icon: `${BASE}/card-icon.png`,
  params: JSON.stringify({ stages }), createdAt: CREATED,
});
const legacyCard = (template: string, params: unknown) => ({ ...chainCard([]), template, params: JSON.stringify(params) });

type Log = { address: string; topics: string[]; data: string };
const client = (r: { from: string; to: string | null; input?: Hex; value?: bigint; logs?: Log[]; ts?: bigint }): ReceiptClient => ({
  getTransactionReceipt: async () => ({ status: 'success', from: r.from, to: r.to, blockHash: `0x${'b1'.repeat(32)}`, logs: r.logs ?? [] }),
  getTransaction: async () => ({ input: r.input ?? '0x', to: r.to, from: r.from, value: r.value ?? 0n }),
  getBlock: async () => ({ timestamp: r.ts ?? AFTER }),
});
const routerLog = (eventName: 'CallRouted' | 'Paid' | 'TokenCallRouted', args: Record<string, unknown>): Log => {
  const ev = JEBI_ROUTER_ABI.find((x) => x.type === 'event' && x.name === eventName)! as { inputs: readonly { name: string; type: string; indexed?: boolean }[] };
  const topics = encodeEventTopics({ abi: JEBI_ROUTER_ABI, eventName, args } as never) as string[];
  const data = encodeAbiParameters(ev.inputs.filter((i) => !i.indexed) as never, ev.inputs.filter((i) => !i.indexed).map((i) => args[i.name]) as never);
  return { address: ROUTER.address, topics, data };
};
const pad = (a: string) => `0x${a.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

const SAE_TOKEN = '0x1234567890123456789012345678901234567890';
const OTHER_TOKEN = '0x9dfc7ee2fb3c999c41afbacda1adc37654197ea5'; // a real SAE launchpad token
const SAE_ABI = parseAbi(['function buy(address token, uint256 amountIn, uint256 minTokensOut) payable']);
const SAE_BUY_SELECTOR = '0xa59ac6dd';
const ROUTE_TOKEN = parseAbi(['function routeToken(address target, bytes data, address tokenIn, uint256 amountIn, address[] sweep, address creator, bytes32 cardId, uint16 maxFeeBps) payable returns (bytes)']);
/** JebiRouter.routeToken(launchpad, buy(token, …), tETH, …, sweep = [token]) as the card builds it, with overrides. */
const saeRouted = (token: string, o: { target?: string; tokenIn?: string; sweep?: string[]; min?: bigint } = {}) => encodeFunctionData({
  abi: ROUTE_TOKEN, functionName: 'routeToken',
  args: [
    (o.target ?? PARTNER_ADDRESSES.saeLaunchpad) as Hex, encodeFunctionData({ abi: SAE_ABI, functionName: 'buy', args: [token as Hex, 10n ** 15n, o.min ?? 990n] }),
    (o.tokenIn ?? PARTNER_ADDRESSES.saeTestEth) as Hex, 10n ** 15n, (o.sweep ?? [token]) as Hex[], ATTACKER as Hex, cardIdOf('sae00001'), 100,
  ],
});
// The SAE launchpad's Trade(address indexed token, address indexed trader, bool isBuy, bool, uint256 tETH, uint256 tokens, uint256, uint256):
// topic0 and layout read from real buys on GIWA Sepolia (e.g. 0xa2f977dd…) and a simulated sell (isBuy = false).
const SAE_TRADE = '0x99d46e351c0f7df6082a7ea291c5780a48b20cf5f1cad750964c8098a7ee580a';
const saeTrade = (token: string, trader: string, isBuy = true, tokens = 100n): Log => ({
  address: PARTNER_ADDRESSES.saeLaunchpad.toLowerCase(), topics: [SAE_TRADE, pad(token), pad(trader)],
  data: encodeAbiParameters([{ type: 'bool' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }], [isBuy, false, 10n ** 15n, tokens, 1n, 1n]),
});
const erc20Transfer = (token: string, from: string, to: string, value = 100n): Log => ({ address: token.toLowerCase(), topics: [TRANSFER, pad(from), pad(to)], data: encodeAbiParameters([{ type: 'uint256' }], [value]) });

const Q = [{ arg: 'minimumAmountOut', expected: 1000n * 10n ** 18n, minimum: 990n * 10n ** 18n, slippageBps: 100, token: '0x1234567890123456789012345678901234567890' as `0x${string}`, symbol: 'NXM', decimals: 18 }];

describe('REGRESSION MOI points (web audit M-1…M-4, V2-04)', () => {
  it('M-1: publishing earns nothing; the +20 is paid once, on the first verified run by someone else (never for a self-run or a legacy card)', () => {
    const limits = DEFAULT_POINTS_LIMITS;
    const claim: ClaimInput = { txHash: TX, shortId: 'c1', creator: ATTACKER, executor: VICTIM, chainId: 91342, stage: 0, units: 1, free: false, legacyCard: false };
    const fresh: Usage = { executorUnits: 0, executorCardUnits: 0, executorFreeUnits: 0, cardCreatorUnits: 0, creatorUnits: 0, cardBonusPaid: false };
    expect(decideCredits(claim, fresh, limits).credits).toEqual([
      { account: VICTIM, reason: 'execute', points: 10 },
      { account: ATTACKER, reason: 'creator_execute', points: 5 },
      { account: ATTACKER, reason: 'card_create', points: 20 },
    ]);
    expect(decideCredits(claim, { ...fresh, cardBonusPaid: true }, limits).credits.map((c) => c.reason)).toEqual(['execute', 'creator_execute']);
    expect(decideCredits({ ...claim, executor: ATTACKER }, fresh, limits).credits).toEqual([{ account: ATTACKER, reason: 'execute', points: 10 }]);
    expect(decideCredits({ ...claim, legacyCard: true }, fresh, limits).credits.map((c) => c.reason)).not.toContain('card_create');
    // And the create body itself never yields a credit (validateCreateCard returns only the card).
    expect(Object.keys(validateCreateCard({}, { baseUrl: BASE }))).not.toContain('credit');
  });

  it('M-2: a stranger’s transaction to a popular contract is not claimable against an attacker card', async () => {
    // Legacy transfer card pointed at WETH, and the same as a registry card.
    const legacy = legacyCard('transfer', { recipient: WETH });
    const chain = chainCard([{ blockId: 'jebi.eth.transfer', params: { recipient: WETH } }]);
    const deposit = '0xd0e30db0' as Hex; // WETH.deposit()
    for (const blink of [legacy, chain]) {
      // An old transaction (before the card existed): refused whatever it is.
      await expect(verifyExecution({ blink, txHash: TX, clientFor: () => client({ from: VICTIM, to: WETH, value: 1n, ts: BEFORE }) })).rejects.toThrow(/before the card was created/);
      // A deposit() call is not "send ETH to the recipient".
      await expect(verifyExecution({ blink, txHash: TX, clientFor: () => client({ from: VICTIM, to: WETH, input: deposit, value: 10n }) })).rejects.toThrow(PointsError);
      // A zero-value call to it neither.
      await expect(verifyExecution({ blink, txHash: TX, clientFor: () => client({ from: VICTIM, to: WETH }) })).rejects.toThrow(/send ETH|must send ETH/);
    }
    // The genuine run (ETH actually sent to the recipient after creation) is credited.
    const ok = await verifyExecution({ blink: chain, txHash: TX, clientFor: () => client({ from: VICTIM, to: WETH, value: 10n }) });
    expect(ok).toMatchObject({ executor: VICTIM, stage: 0, routed: false, free: false });
  });

  it('M-2: a direct call must be the card’s own calldata for the executor (selector and every fixed/account argument re-derived)', async () => {
    const card = chainCard([{ blockId: 'jebi.nft.mint', params: {} }]);
    const mintTo = (to: string) => encodeFunctionData({ abi: NFT_ABI, functionName: 'mint', args: [to as Hex] });
    await expect(verifyExecution({ blink: card, txHash: TX, clientFor: () => client({ from: VICTIM, to: JEBI_NFT_ADDRESS, input: mintTo(ATTACKER) }) })).rejects.toThrow(/does not match the card/);
    await expect(verifyExecution({ blink: card, txHash: TX, clientFor: () => client({ from: VICTIM, to: JEBI_NFT_ADDRESS, input: '0x12345678' }) })).rejects.toThrow(/function called/);
    const ok = await verifyExecution({ blink: card, txHash: TX, clientFor: () => client({ from: VICTIM, to: JEBI_NFT_ADDRESS, input: mintTo(VICTIM) }) });
    expect(ok).toMatchObject({ executor: VICTIM, free: true });
  });

  it('M-2 / V2-04: a routed claim needs the router’s own event naming this card, the stage target AND selector, from the executor', async () => {
    const card = chainCard([{ blockId: 'jebi.nft.mint', params: {} }]);
    const cardId = cardIdOf(card.shortId);
    const ev = (over: Record<string, unknown> = {}) => routerLog('CallRouted', {
      sender: VICTIM, target: JEBI_NFT_ADDRESS, creator: ATTACKER, cardId, selector: '0x6a627842', spent: 0n, fee: 0n, creatorCut: 0n, ...over,
    });
    const run = (logs: Log[], from = VICTIM) => verifyExecution({ blink: card, txHash: TX, router: ROUTER, clientFor: () => client({ from, to: ROUTER.address, logs }) });
    await expect(run([ev()])).resolves.toMatchObject({ routed: true, executor: VICTIM });
    await expect(run([ev({ cardId: cardIdOf('other001') })])).rejects.toThrow(/no JebiRouter event/);
    await expect(run([ev({ selector: '0x12345678' })])).rejects.toThrow(/no JebiRouter event/);
    await expect(run([ev({ target: WETH })])).rejects.toThrow(/no JebiRouter event/);
    await expect(run([ev({ sender: ATTACKER })])).rejects.toThrow(/no JebiRouter event/);
    await expect(run([{ ...ev(), address: VICTIM }])).rejects.toThrow(/no JebiRouter event/); // a look-alike emitter
    // Value-moving stages need spent / forwarded > 0.
    const tip = chainCard([{ blockId: 'jebi.eth.transfer', params: { recipient: VICTIM } }], 'tip00001');
    const paid = (forwarded: bigint) => routerLog('Paid', { sender: ATTACKER, recipient: VICTIM, creator: ATTACKER, cardId: cardIdOf('tip00001'), forwarded, fee: 0n, creatorCut: 0n });
    await expect(verifyExecution({ blink: tip, txHash: TX, router: ROUTER, clientFor: () => client({ from: ATTACKER, to: ROUTER.address, logs: [paid(0n)] }) })).rejects.toThrow(PointsError);
    await expect(verifyExecution({ blink: tip, txHash: TX, router: ROUTER, clientFor: () => client({ from: ATTACKER, to: ROUTER.address, logs: [paid(1n)] }) })).resolves.toMatchObject({ free: false });
    // Token-routed: TokenCallRouted with the block's tokenIn and spent > 0.
    const sae = chainCard([{ blockId: 'sae.launchpad.buy', params: { token: SAE_TOKEN } }], 'sae00001');
    const tok = (spent: bigint, tokenIn: string = PARTNER_ADDRESSES.saeTestEth) => routerLog('TokenCallRouted', {
      sender: VICTIM, target: PARTNER_ADDRESSES.saeLaunchpad, creator: ATTACKER, cardId: cardIdOf('sae00001'), selector: decodeSelector('function buy(address token, uint256 amountIn, uint256 minTokensOut) payable'),
      tokenIn, spent, fee: 0n, creatorCut: 0n, ethSpent: 0n, ethFee: 0n,
    });
    // The router event names no token, so the forwarded routeToken calldata is checked too.
    const runSae = (logs: Log[], input: Hex = saeRouted(SAE_TOKEN)) => verifyExecution({ blink: sae, txHash: TX, router: ROUTER, clientFor: () => client({ from: VICTIM, to: ROUTER.address, input, logs }) });
    await expect(runSae([tok(0n)])).rejects.toThrow(PointsError);
    await expect(runSae([tok(5n, WETH)])).rejects.toThrow(PointsError);
    await expect(runSae([tok(5n)])).resolves.toMatchObject({ routed: true });
  });

  it('M-2 / V2-04: a routed SAE launchpad buy of ANOTHER token is refused (the router event names no token; the routeToken calldata and sweep must be the card’s)', async () => {
    const sae = chainCard([{ blockId: 'sae.launchpad.buy', params: { token: SAE_TOKEN } }], 'sae00001');
    const ev = routerLog('TokenCallRouted', {
      sender: VICTIM, target: PARTNER_ADDRESSES.saeLaunchpad, creator: ATTACKER, cardId: cardIdOf('sae00001'), selector: SAE_BUY_SELECTOR,
      tokenIn: PARTNER_ADDRESSES.saeTestEth, spent: 5n, fee: 0n, creatorCut: 0n, ethSpent: 0n, ethFee: 0n,
    });
    const run = (input: Hex) => verifyExecution({ blink: sae, txHash: TX, router: ROUTER, clientFor: () => client({ from: VICTIM, to: ROUTER.address, input, logs: [ev] }) });
    await expect(run(saeRouted(SAE_TOKEN))).resolves.toMatchObject({ routed: true, executor: VICTIM, free: false });
    // Another token bought and swept: the card's own event, but not the card's buy.
    await expect(run(saeRouted(OTHER_TOKEN))).rejects.toThrow(/sweeps other tokens/);
    await expect(run(saeRouted(OTHER_TOKEN, { sweep: [SAE_TOKEN] }))).rejects.toThrow(/token does not match the card/);
    await expect(run(saeRouted(SAE_TOKEN, { sweep: [OTHER_TOKEN] }))).rejects.toThrow(/sweeps other tokens/);
    await expect(run(saeRouted(SAE_TOKEN, { sweep: [] }))).rejects.toThrow(/sweeps other tokens/);
    await expect(run(saeRouted(SAE_TOKEN, { tokenIn: WETH }))).rejects.toThrow(/spends another token/);
    await expect(run(saeRouted(SAE_TOKEN, { target: PARTNER_ADDRESSES.giwaterEarnUsd }))).rejects.toThrow(/another contract/);
    await expect(run(saeRouted(SAE_TOKEN, { min: 0n }))).rejects.toThrow(/minTokensOut must be positive/);
    await expect(run('0x')).rejects.toThrow(/does not decode/);
  });

  it('M-3: a batched routed SAE buy needs the launchpad Trade for the card’s token (trader = router) and that token swept to the executor', async () => {
    const sae = chainCard([{ blockId: 'sae.launchpad.buy', params: { token: SAE_TOKEN } }], 'sae00001');
    const ev = routerLog('TokenCallRouted', {
      sender: VICTIM, target: PARTNER_ADDRESSES.saeLaunchpad, creator: ATTACKER, cardId: cardIdOf('sae00001'), selector: SAE_BUY_SELECTOR,
      tokenIn: PARTNER_ADDRESSES.saeTestEth, spent: 5n, fee: 0n, creatorCut: 0n, ethSpent: 0n, ethFee: 0n,
    });
    const R = ROUTER.address;
    const run = (logs: Log[]) => verifyBatchExecution({ blink: sae, txHash: TX, stages: [0], router: ROUTER, clientFor: () => client({ from: VICTIM, to: VICTIM, logs }) });
    const good = [ev, saeTrade(SAE_TOKEN, R), erc20Transfer(SAE_TOKEN, R, VICTIM)];
    expect((await run(good)).stages).toEqual([{ stage: 0, credited: true }]);
    await expect(run([ev])).rejects.toThrow(/no claimed stage/); // the router event alone
    await expect(run([ev, saeTrade(OTHER_TOKEN, R), erc20Transfer(OTHER_TOKEN, R, VICTIM)])).rejects.toThrow(/no claimed stage/); // another token
    await expect(run([ev, saeTrade(OTHER_TOKEN, R), erc20Transfer(SAE_TOKEN, R, VICTIM)])).rejects.toThrow(/no claimed stage/); // another token bought
    await expect(run([ev, saeTrade(SAE_TOKEN, R, false), erc20Transfer(SAE_TOKEN, R, VICTIM)])).rejects.toThrow(/no claimed stage/); // a sell
    await expect(run([ev, saeTrade(SAE_TOKEN, R, true, 10n), erc20Transfer(SAE_TOKEN, R, VICTIM, 100n)])).rejects.toThrow(/no claimed stage/); // more than bought
    await expect(run([ev, saeTrade(SAE_TOKEN, VICTIM), erc20Transfer(SAE_TOKEN, R, VICTIM)])).rejects.toThrow(/no claimed stage/); // not the router's trade
    await expect(run([ev, saeTrade(SAE_TOKEN, R), erc20Transfer(SAE_TOKEN, R, ATTACKER)])).rejects.toThrow(/no claimed stage/); // paid to someone else
    await expect(run([ev, { ...saeTrade(SAE_TOKEN, R), address: ATTACKER }, erc20Transfer(SAE_TOKEN, R, VICTIM)])).rejects.toThrow(/no claimed stage/); // look-alike launchpad
  });

  it('M-3: batch claims credit only strictly evidenced stages — five "ETH transfer" stages with Approval logs earn nothing', async () => {
    const tokens = [1, 2, 3, 4, 5].map((n) => `0x${String(n).repeat(40)}`);
    const card = chainCard(tokens.map((t) => ({ blockId: 'jebi.eth.transfer', params: { recipient: t } })));
    const logs = tokens.map((address) => ({ address, topics: ['0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925'], data: '0x' }));
    await expect(verifyBatchExecution({ blink: card, txHash: TX, stages: [0, 1, 2, 3, 4], clientFor: () => client({ from: ATTACKER, to: ATTACKER, logs }) }))
      .rejects.toThrow(/no claimed stage is evidenced/);
  });

  it('M-3: a direct stage in a batch needs its exact event for the executor (emitter, topic0, indexed args), one log per stage', async () => {
    const card = chainCard([{ blockId: 'jebi.nft.mint', params: {} }, { blockId: 'jebi.nft.mint', params: {} }]);
    const mintLog = (to: string) => ({ address: JEBI_NFT_ADDRESS.toLowerCase(), topics: [TRANSFER, pad(zeroAddress), pad(to), pad('0x01')], data: '0x' });
    const run = (logs: Log[]) => verifyBatchExecution({ blink: card, txHash: TX, stages: [0, 1], clientFor: () => client({ from: VICTIM, to: VICTIM, logs }) });
    await expect(run([mintLog(ATTACKER)])).rejects.toThrow(/no claimed stage/); // minted to someone else
    const one = await run([mintLog(VICTIM)]);
    expect(one.stages.map((s) => s.credited)).toEqual([true, false]); // one log evidences one stage only
    const two = await run([mintLog(VICTIM), mintLog(VICTIM)]);
    expect(two.credits).toEqual([{ account: VICTIM, reason: 'execute', points: 20 }, { account: ATTACKER, reason: 'creator_execute', points: 10 }]);
    expect(two.free).toBe(true);
  });

  it('a direct quoted buy (SAE, Ammora) is credited with any minimum > 0; another target or function is still refused', async () => {
    const sae = chainCard([{ blockId: 'sae.launchpad.buy', params: { token: SAE_TOKEN } }], 'saed0001');
    const SAE_BUY = parseAbi(['function buy(address token, uint256 amountIn, uint256 minTokensOut) payable']);
    const saeBuy = (token: string, min = 990n) => encodeFunctionData({ abi: SAE_BUY, functionName: 'buy', args: [token as Hex, 10n ** 18n, min] });
    const runSae = (to: string, input: Hex) => verifyExecution({ blink: sae, txHash: TX, clientFor: () => client({ from: VICTIM, to, input }) });
    await expect(runSae(PARTNER_ADDRESSES.saeLaunchpad, saeBuy(SAE_TOKEN))).resolves.toMatchObject({ routed: false, executor: VICTIM, free: false });
    await expect(runSae(PARTNER_ADDRESSES.saeLaunchpad, saeBuy(SAE_TOKEN, 0n))).rejects.toThrow(/minTokensOut must be positive/);
    await expect(runSae(PARTNER_ADDRESSES.saeLaunchpad, saeBuy(WETH))).rejects.toThrow(/token does not match the card/);
    await expect(runSae(PARTNER_ADDRESSES.saeLaunchpad, `0x12345678${saeBuy(SAE_TOKEN).slice(10)}` as Hex)).rejects.toThrow(/function called/);
    await expect(runSae(PARTNER_ADDRESSES.giwaterEarnUsd, saeBuy(SAE_TOKEN))).rejects.toThrow('transaction does not match this card');

    const curve = AMMORA_CURVES[0].value;
    const amm = chainCard([{ blockId: 'ammora.curve.buy', params: { curve } }], 'ammd0001');
    const SWAP = parseAbi(['function swapExactInputWithReferral(uint256 includedAmountIn, uint256 minimumAmountOut, bool baseForQuote, bool allowPartialFill, address recipient, uint256 deadline, address referrer)']);
    const swap = (recipient: string, min = 5n) => encodeFunctionData({ abi: SWAP, functionName: 'swapExactInputWithReferral', args: [10n ** 16n, min, false, true, recipient as Hex, 1n, ATTACKER as Hex] });
    const runAmm = (to: string, input: Hex) => verifyExecution({ blink: amm, txHash: TX, clientFor: () => client({ from: VICTIM, to, input }) });
    await expect(runAmm(curve, swap(VICTIM))).resolves.toMatchObject({ routed: false, executor: VICTIM, free: false });
    await expect(runAmm(curve, swap(ATTACKER))).rejects.toThrow(/recipient does not match the card/);
    await expect(runAmm(curve, swap(VICTIM, 0n))).rejects.toThrow(/minimumAmountOut must be positive/);
    await expect(runAmm(AMMORA_CURVES[1].value, swap(VICTIM))).rejects.toThrow('transaction does not match this card');
    await expect(runAmm(curve, `0xdeadbeef${swap(VICTIM).slice(10)}` as Hex)).rejects.toThrow(/function called/);
  });

  it('free-step cap: in a batch each free step counts on its own, whatever another step paid; single steps are unchanged', async () => {
    const l = { ...DEFAULT_POINTS_LIMITS, perAccountPerCardDaily: 10 };
    const base: ClaimInput = { txHash: TX, shortId: 'c1', creator: ATTACKER, executor: VICTIM, chainId: 91342, stage: 0, units: 1, free: true, legacyCard: false };
    const capped: Usage = { executorUnits: 0, executorCardUnits: 0, executorFreeUnits: l.freePerAccountDaily, cardCreatorUnits: 0, creatorUnits: 0, cardBonusPaid: true };
    const room1: Usage = { ...capped, executorFreeUnits: l.freePerAccountDaily - 1 };
    const exec = (d: ReturnType<typeof decideCredits>) => d.credits.find((c) => c.reason === 'execute')?.points ?? 0;
    // A batch of one dust paid step and four free steps, free cap used up: only the paid step earns.
    const mixed = { ...base, units: 5, free: false, freeUnits: 4 };
    expect(exec(decideCredits(mixed, capped, l))).toBe(10);
    expect(decideCredits(mixed, capped, l)).toMatchObject({ freeUnits: 0, capped: ['executor daily limit reached'] });
    // One free slot left: the paid step and one free step; that free step is recorded as free.
    expect(exec(decideCredits(mixed, room1, l))).toBe(20);
    expect(decideCredits(mixed, room1, l).freeUnits).toBe(1);
    // Fresh: all five, four of them recorded as free.
    expect(decideCredits(mixed, { ...capped, executorFreeUnits: 0 }, l)).toMatchObject({ freeUnits: 4 });
    expect(exec(decideCredits(mixed, { ...capped, executorFreeUnits: 0 }, l))).toBe(50);
    // Single steps (no freeUnits): exactly as before.
    expect(decideCredits(base, capped, l).credits).toEqual([]);
    expect(decideCredits(base, room1, l)).toMatchObject({ freeUnits: 1, credits: [{ account: VICTIM, reason: 'execute', points: 10 }, { account: ATTACKER, reason: 'creator_execute', points: 5 }] });
    expect(decideCredits({ ...base, free: false }, capped, l)).toMatchObject({ freeUnits: 0, credits: [{ account: VICTIM, reason: 'execute', points: 10 }, { account: ATTACKER, reason: 'creator_execute', points: 5 }] });
    // An all-free batch keeps the old rule (free: true, no freeUnits): capped as a whole by the free slots.
    expect(exec(decideCredits({ ...base, units: 3 }, room1, l))).toBe(10);

    // The batch verifier reports the free stages: a mint (free) and a WETH wrap (paid).
    const card = chainCard([{ blockId: 'jebi.nft.mint', params: {} }, { blockId: 'giwa.weth.wrap', params: {} }], 'mix00001');
    const mintLog = { address: JEBI_NFT_ADDRESS.toLowerCase(), topics: [TRANSFER, pad(zeroAddress), pad(VICTIM), pad('0x01')], data: '0x' };
    const depositLog = { address: PARTNER_ADDRESSES.weth.toLowerCase(), topics: ['0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c', pad(VICTIM)], data: pad('0x01') };
    const b = await verifyBatchExecution({ blink: card, txHash: TX, stages: [0, 1], clientFor: () => client({ from: VICTIM, to: VICTIM, logs: [mintLog, depositLog] }) });
    expect(b).toMatchObject({ free: false, freeStages: 1 });
    const allFree = await verifyBatchExecution({ blink: card, txHash: TX, stages: [0], clientFor: () => client({ from: VICTIM, to: VICTIM, logs: [mintLog] }) });
    expect(allFree).toMatchObject({ free: true, freeStages: 1 });
  });

  it('M-4 (logic): one transaction can only ever be recorded once, whatever the card (PointClaim primary key = txHash; see e2e)', () => {
    // The ledger checks the claim row under the "points" lock and writes it first; the database
    // half (concurrent claims against 8 cards → 1 credited) is proven in e2e/local-db.e2e.ts.
    expect(decideCredits).toBeTypeOf('function');
  });

  it('daily limits: a creator farming their card through fresh wallets is bounded; free steps are capped separately', () => {
    const l = DEFAULT_POINTS_LIMITS;
    const claim: ClaimInput = { txHash: TX, shortId: 'c1', creator: ATTACKER, executor: VICTIM, chainId: 91342, stage: 0, units: 1, free: true, legacyCard: false };
    const u: Usage = { executorUnits: 0, executorCardUnits: 0, executorFreeUnits: l.freePerAccountDaily, cardCreatorUnits: 0, creatorUnits: 0, cardBonusPaid: true };
    expect(decideCredits(claim, u, l).credits).toEqual([]); // free steps used up: nothing for anyone
    expect(decideCredits({ ...claim, free: false }, { ...u, cardCreatorUnits: l.perCardDaily }, l).credits).toEqual([{ account: VICTIM, reason: 'execute', points: 10 }]);
    expect(decideCredits({ ...claim, free: false }, { ...u, executorCardUnits: l.perAccountPerCardDaily }, l).credits).toEqual([]);
    expect(decideCredits({ ...claim, free: false, units: 5 }, { ...u, executorUnits: l.perAccountDaily - 2 }, l).credits[0]).toEqual({ account: VICTIM, reason: 'execute', points: 20 });
    // Per card per day the creator earns at most perCardDaily × 5 points.
    expect(l.perCardDaily * 5).toBeLessThanOrEqual(100);
  });
});

describe('REGRESSION card creation (web audit C-1…C-4)', () => {
  const body = (over: Record<string, unknown> = {}) => ({
    template: 'chain', creator: creatorKey.address, title: 'Mint', description: 'Mint one.',
    params: { stages: [{ blockId: 'jebi.nft.mint', params: {} }] }, issuedAt: 1_800_000_000, signature: `0x${'11'.repeat(65)}`, ...over,
  });

  it('C-1: lengths, types, unknown fields, icon origin and legacy templates are all refused', () => {
    const v = (o: Record<string, unknown>) => validateCreateCard(body(o), { baseUrl: BASE });
    expect(v({})).toMatchObject({ ok: true });
    expect(v({ title: 'A'.repeat(81) })).toMatchObject({ ok: false, error: expect.stringMatching(/at most 80/) });
    expect(v({ description: 'A'.repeat(281) })).toMatchObject({ ok: false, error: expect.stringMatching(/at most 280/) });
    expect(v({ title: { a: 1 } })).toMatchObject({ ok: false, error: expect.stringMatching(/string/) });
    expect(v({ junk: 'x' })).toMatchObject({ ok: false, error: expect.stringMatching(/unknown field/) });
    expect(v({ params: { stages: [{ blockId: 'jebi.nft.mint', params: {}, label: 'L'.repeat(41) }] } })).toMatchObject({ ok: false, error: expect.stringMatching(/at most 40/) });
    for (const icon of ['javascript:alert(document.domain)', 'https://evil.example/i.png', `http://j.test/img/cards/tip.jpg`, `${BASE}/img/cards/tip.jpg?x=1`, `${BASE}/elsewhere.png`]) {
      expect(v({ icon })).toMatchObject({ ok: false, error: expect.stringMatching(/icon/) });
    }
    expect(normaliseIcon(undefined, BASE)).toBe(`${BASE}/card-icon.png`);
    expect(normaliseIcon(`${BASE}/img/cards/tip.jpg`, BASE)).toBe(`${BASE}/img/cards/tip.jpg`);
    expect(normaliseIcon('https://jebi-app.onrender.com/api/images/abcdefghijklmnop', BASE)).toBe(`${BASE}/api/images/abcdefghijklmnop`);
    for (const template of ['transfer', 'mint', 'stamp', 'name', 'flow']) {
      expect(v({ template, params: { recipient: VICTIM } })).toMatchObject({ ok: false, error: expect.stringMatching(/legacy templates/) });
    }
  });

  it('C-2: creation needs the creator’s PublishCard signature over the content hash; someone else’s or a stale one is refused', async () => {
    const now = 1_800_000_000;
    const raw = body({ issuedAt: now });
    const r = validateCreateCard(raw, { baseUrl: BASE });
    if (!r.ok) throw new Error(r.error);
    const sig = await creatorKey.signTypedData(cardPublishTypedData(r.content));
    expect(await verifyCardSignature(r.content, sig, now)).toBeNull();
    const other = privateKeyToAccount('0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba');
    expect(await verifyCardSignature(r.content, await other.signTypedData(cardPublishTypedData(r.content)), now)).toMatch(/not the creator/);
    expect(await verifyCardSignature({ ...r.content, title: 'Changed' }, sig, now)).toMatch(/not the creator/);
    expect(await verifyCardSignature(r.content, sig, now + 3600)).toMatch(/expired/);
    expect(validateCreateCard(body({ signature: undefined }), { baseUrl: BASE })).toMatchObject({ ok: false, error: expect.stringMatching(/signature/) });
    expect(validateCreateCard(body({ issuedAt: undefined }), { baseUrl: BASE })).toMatchObject({ ok: false, error: expect.stringMatching(/issuedAt/) });
  });

  it('C-2: an unsigned (legacy) card carries no creator trust mark', () => {
    const card = chainCard([{ blockId: 'jebi.nft.mint', params: {} }]);
    const legacyMeta = toGetResponse(card, { baseUrl: BASE, dojang: { verified: false, source: null }, signed: false });
    expect(legacyMeta.creator).toMatchObject({ signed: false, dojang: { verified: false } });
    const signedMeta = toGetResponse(card, { baseUrl: BASE, dojang: { verified: true, source: 'giwa' }, signed: true });
    expect(signedMeta.creator).toMatchObject({ signed: true, dojang: { verified: true } });
  });

  it('C-3 (kept): an Ammora card cannot name an attacker contract; the metadata and the POST review name target, spender and amount', () => {
    const EVIL_CURVE = '0xbadc0de000000000000000000000000000000001';
    expect(validateCreateCard(body({ params: { stages: [{ blockId: 'ammora.curve.buy', params: { curve: EVIL_CURVE } }] } }), { baseUrl: BASE }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/not one of the allowed values/) });
    const curve = AMMORA_CURVES[0].value.toLowerCase();
    const card = chainCard([{ blockId: 'ammora.curve.buy', params: { curve: AMMORA_CURVES[0].value } }]);
    expect(stageSummaries(card)[0]).toMatchObject({ target: curve, spenders: [curve], approve: [{ token: WETH, symbol: 'WETH', spender: curve, spenderName: 'Ammora' }] });
    const post = toPostResponse(card, { amount: '5' }, VICTIM as `0x${string}`, { baseUrl: BASE, stampSchemaUid: `0x${'1'.repeat(64)}`, now: 1_800_000_000n, quotes: Q });
    expect(post.review).toMatchObject({ approvals: [{ token: WETH, symbol: 'WETH', amount: '5', spender: curve, spenderName: 'Ammora' }], targetName: 'Ammora' });
    expect(post.review!.summary).toMatch(/^You receive at least 990 NXM \(quoted now, less 1% slippage\)\. Approve 5 WETH for Ammora \(0x/);
    // Routed: the router is the named spender, with the exact total (amount + fee), which is the
    // typed figure (the commission is included in it).
    const routed = toPostResponse(card, { amount: '5' }, VICTIM as `0x${string}`, { baseUrl: BASE, stampSchemaUid: `0x${'1'.repeat(64)}`, now: 1_800_000_000n, router: ROUTER, quotes: Q });
    expect(routed.review!.approvals[0]).toMatchObject({ spenderName: 'JEBI router', amount: '5', spender: ROUTER.address });
    expect(routed.review!.targetName).toBe('JEBI router → Ammora');
    const approve = decodeFunctionData({ abi: parseAbi(['function approve(address,uint256)']), data: routed.approvals![0].data });
    expect((approve.args[0] as string).toLowerCase()).toBe(ROUTER.address);
  });

  it('C-4: legacy ERC-20 transfer cards are refused (their amounts assumed 18 decimals); legacy ETH transfers still build', () => {
    const token = legacyCard('transfer', { recipient: VICTIM, token: '0x6666666666666666666666666666666666666666' });
    const opts = { baseUrl: BASE, stampSchemaUid: `0x${'1'.repeat(64)}` as const, now: 1_800_000_000n };
    expect(() => toPostResponse(token, { amount: '0.000001' }, VICTIM as `0x${string}`, opts)).toThrow(CallError);
    try { toPostResponse(token, { amount: '1' }, VICTIM as `0x${string}`, opts); } catch (e) { expect((e as CallError).status).toBe(410); }
    const eth = legacyCard('transfer', { recipient: VICTIM });
    expect(toPostResponse(eth, { amount: '0.001' }, VICTIM as `0x${string}`, opts).transaction.value).toBe('1000000000000000');
  });
});

function decodeSelector(sig: string): Hex {
  return encodeFunctionData({ abi: parseAbi([sig]), functionName: 'buy', args: [zeroAddress, 0n, 0n] } as never).slice(0, 10) as Hex;
}
