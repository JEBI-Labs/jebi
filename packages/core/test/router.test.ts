import { describe, it, expect } from 'vitest';
import { decodeFunctionData, keccak256, parseEther, toHex, toFunctionSelector } from 'viem';
import {
  quoteRouterFee, quoteTokenFee, routerCallsFor, routerConfigPlan, cardIdOf, routeTx, isRouted, parseRouterConfig, JEBI_ROUTER_ABI, DEFAULT_FEE_BPS,
} from '../src/router';
import { JEBI_NFT_ADDRESS, PARTNER_ADDRESSES, AMMORA_CURVES } from '../src/blocks.seed';
import { blockRegistry } from '../src/registry';
import { buildBlockTx } from '../src/blocks';

const A = '0x1111111111111111111111111111111111111111' as const;
const B = '0x2222222222222222222222222222222222222222' as const;
const ROUTER = { address: '0x9999999999999999999999999999999999999999' as const, feeBps: 100 };

describe('quoteRouterFee', () => {
  it('charges the fee on top (1% default)', () => {
    expect(DEFAULT_FEE_BPS).toBe(100);
    expect(quoteRouterFee(parseEther('1'), 100)).toEqual({ fee: parseEther('0.01'), total: parseEther('1.01') });
    expect(quoteRouterFee(parseEther('0.05'), 250)).toEqual({ fee: parseEther('0.00125'), total: parseEther('0.05125') });
  });
  it('floors like Solidity and is zero for zero', () => {
    expect(quoteRouterFee(99n, 100)).toEqual({ fee: 0n, total: 99n });
    expect(quoteRouterFee(12345n, 100)).toEqual({ fee: 123n, total: 12468n });
    expect(quoteRouterFee(0n, 100)).toEqual({ fee: 0n, total: 0n });
  });
});

describe('quoteTokenFee', () => {
  it('rounds the token fee up, like JebiRouter.quoteToken', () => {
    expect(quoteTokenFee(99n, 100)).toEqual({ fee: 1n, total: 100n });
    expect(quoteTokenFee(100n, 100)).toEqual({ fee: 1n, total: 101n });
    expect(quoteTokenFee(101n, 100)).toEqual({ fee: 2n, total: 103n });
    expect(quoteTokenFee(parseEther('1'), 100)).toEqual({ fee: parseEther('0.01'), total: parseEther('1.01') });
    expect(quoteTokenFee(0n, 100)).toEqual({ fee: 0n, total: 0n });
    expect(quoteTokenFee(12345n, 0)).toEqual({ fee: 0n, total: 12345n });
  });
});

describe('routerCallsFor (the router allowlist the seed needs)', () => {
  it('allows exactly the routed (target, selector) pairs and watches tETH for the SAE launchpad', () => {
    const calls = routerCallsFor(blockRegistry.blocks);
    const byBlock = Object.fromEntries(calls.flatMap((c) => c.blocks.map((b) => [b, c])));
    expect(Object.keys(byBlock).sort()).toEqual(['ammora.curve.buy', 'ammora.swap.buy', 'ammora.tamm.buy', 'giwater.earn.deposit', 'giwater.sentusd.deposit', 'giwater.swap.eth-buy', 'giwater.yzsyrup.deposit', 'jebi.nft.mint', 'pabal.agent.buy-hblmp', 'pabal.agent.buy-ibn', 'sae.launchpad.buy']);
    // The Giwater ETH buy: exactly (UniversalRouter, execute), no watched token. route moves ETH
    // only, Permit2 is never a target, and the Universal Router holds no positions.
    expect(calls.filter((c) => c.blocks.includes('giwater.swap.eth-buy'))).toEqual([
      { target: PARTNER_ADDRESSES.giwaterUniversalRouter, selector: '0x3593564c', blocks: ['giwater.swap.eth-buy'] },
    ]);
    expect(calls.some((c) => c.target.toLowerCase() === '0x000000000022d473030f116ddee9f6b43ac78ba3')).toBe(false);
    expect(byBlock['jebi.nft.mint']).toMatchObject({ target: JEBI_NFT_ADDRESS, selector: toFunctionSelector('function mint(address to)') });
    expect(byBlock['giwater.earn.deposit'].selector).toBe(toFunctionSelector('function deposit(uint256,address)'));
    // Each Giwater vault is its own (vault, deposit) pair; no watched token (the vault pulls with an allowance).
    expect(byBlock['giwater.sentusd.deposit']).toEqual({ target: PARTNER_ADDRESSES.giwaterSentUsd, selector: '0x6e553f65', blocks: ['giwater.sentusd.deposit'] });
    expect(byBlock['giwater.yzsyrup.deposit']).toEqual({ target: PARTNER_ADDRESSES.giwaterYzSyrup, selector: '0x6e553f65', blocks: ['giwater.yzsyrup.deposit'] });
    expect(byBlock['sae.launchpad.buy'].watchToken).toBe(PARTNER_ADDRESSES.saeTestEth);
    // Every listed curve (retired ones included: their cards still route until they say otherwise).
    const curveCalls = calls.filter((c) => c.blocks.includes('ammora.curve.buy'));
    expect(curveCalls.map((c) => c.target)).toEqual(AMMORA_CURVES.map((c) => c.value));
    expect(new Set(curveCalls.map((c) => c.selector))).toEqual(new Set([toFunctionSelector('function swapExactInputWithReferral(uint256,uint256,bool,bool,address,uint256,address)')]));
    // The staking block credits msg.sender: never on the router.
    expect(calls.some((c) => c.blocks.includes('ammora.tamm.stake'))).toBe(false);
    expect(calls.every((c) => c.selector !== '0x00000000')).toBe(true);
  });
});

describe('cardIdOf', () => {
  it('is keccak256 of the shortId string', () => {
    expect(cardIdOf('ab12cd34')).toBe(keccak256(toHex('ab12cd34')));
  });
});

describe('parseRouterConfig', () => {
  it('unset → undefined; defaults bps to 100; validates', () => {
    expect(parseRouterConfig(undefined, undefined)).toBeUndefined();
    expect(parseRouterConfig('  ', '50')).toBeUndefined();
    expect(parseRouterConfig(ROUTER.address, undefined)).toEqual({ address: ROUTER.address, feeBps: 100 });
    expect(parseRouterConfig(ROUTER.address, '250')).toEqual({ address: ROUTER.address, feeBps: 250 });
    expect(() => parseRouterConfig('0x12', undefined)).toThrow('invalid JEBI_ROUTER');
    expect(() => parseRouterConfig(ROUTER.address, '501')).toThrow('invalid JEBI_FEE_BPS');
    expect(() => parseRouterConfig(ROUTER.address, '1.5')).toThrow('invalid JEBI_FEE_BPS');
  });
});

describe('isRouted', () => {
  it('only routable GIWA non-builtin blocks with a router configured', () => {
    const get = (id: string) => blockRegistry.get(id)!;
    expect(isRouted(get('jebi.eth.transfer'), ROUTER)).toBe(true);
    expect(isRouted(get('jebi.nft.mint'), ROUTER)).toBe(true);
    expect(isRouted(get('jebi.names.claim'), ROUTER)).toBe(false);
    expect(isRouted(get('jebi.eas.stamp'), ROUTER)).toBe(false);
    expect(isRouted(get('jebi.nft.mint'), undefined)).toBe(false);
    expect(isRouted({ ...get('jebi.nft.mint'), chainId: 11155111 }, ROUTER)).toBe(false);
  });
});

describe('routeTx', () => {
  const cardId = cardIdOf('ab12cd34');
  it('plain ETH send → pay(recipient, creator, cardId, maxFeeBps) with value + fee', () => {
    const direct = buildBlockTx(blockRegistry.get('jebi.eth.transfer')!, {
      creatorParams: { recipient: B }, userParams: { amount: '1' }, account: A, creator: A, now: 0n,
    });
    const { transaction, fee, total } = routeTx(direct, { router: ROUTER, creator: A, cardId });
    expect(transaction.to).toBe(ROUTER.address);
    expect(transaction.value).toBe(parseEther('1.01').toString());
    expect(fee).toBe(parseEther('0.01'));
    expect(total).toBe(parseEther('1.01'));
    const { functionName, args } = decodeFunctionData({ abi: JEBI_ROUTER_ABI, data: transaction.data });
    expect(functionName).toBe('pay');
    expect(args).toEqual([B, A, cardId, ROUTER.feeBps]);
  });
  it('contract call → route(target, data, creator, cardId, maxFeeBps)', () => {
    const direct = buildBlockTx(blockRegistry.get('jebi.nft.mint')!, {
      creatorParams: {}, userParams: {}, account: A, creator: B, now: 0n,
    });
    const { transaction } = routeTx(direct, { router: ROUTER, creator: B, cardId });
    expect(transaction.value).toBe('0');
    expect(transaction.chainId).toBe(91342);
    const { functionName, args } = decodeFunctionData({ abi: JEBI_ROUTER_ABI, data: transaction.data });
    expect(functionName).toBe('route');
    expect(args).toEqual([direct.to, direct.data, B, cardId, ROUTER.feeBps]);
  });
});

describe('routerConfigPlan (configure: watched tokens before the allowlist)', () => {
  const calls = routerCallsFor(blockRegistry.blocks);
  const ZERO = '0x0000000000000000000000000000000000000000';
  const MARKET = PARTNER_ADDRESSES.pabalCurveMarket;
  const LAUNCHPAD = PARTNER_ADDRESSES.saeLaunchpad;

  it('on a fresh router: every watched token is set first, then one setCalls with every pair', () => {
    const plan = routerConfigPlan(calls, { allowed: () => false, watched: () => ZERO });
    expect(plan.map((s) => (s.kind === 'setWatchToken' ? [s.target, s.token] : s.kind))).toEqual([
      [LAUNCHPAD, PARTNER_ADDRESSES.saeTestEth], [MARKET, PARTNER_ADDRESSES.pabalPusd], 'setCalls',
    ]);
    expect(plan[2].kind === 'setCalls' && plan[2].calls).toEqual(calls);
  });

  it('today (everything but Pabal configured): setWatchToken(market, PUSD), then setCalls(market, buy)', () => {
    const isMarket = (t: string) => t.toLowerCase() === MARKET.toLowerCase();
    const plan = routerConfigPlan(calls, {
      allowed: (c) => !isMarket(c.target),
      watched: (t) => (t.toLowerCase() === LAUNCHPAD.toLowerCase() ? PARTNER_ADDRESSES.saeTestEth.toLowerCase() : ZERO),
    });
    const blocks = ['pabal.agent.buy-ibn', 'pabal.agent.buy-hblmp'];
    expect(plan).toEqual([
      { kind: 'setWatchToken', target: MARKET, token: PARTNER_ADDRESSES.pabalPusd, blocks },
      { kind: 'setCalls', calls: [{ target: MARKET, selector: '0x40993b26', watchToken: PARTNER_ADDRESSES.pabalPusd, blocks }] },
    ]);
  });

  it('a configured router needs nothing; a missing watched token alone is still set', () => {
    const want = new Map(calls.filter((c) => c.watchToken).map((c) => [c.target.toLowerCase(), c.watchToken!]));
    expect(routerConfigPlan(calls, { allowed: () => true, watched: (t) => want.get(t.toLowerCase()) ?? ZERO })).toEqual([]);
    expect(routerConfigPlan(calls, { allowed: () => true, watched: () => ZERO }).map((s) => s.kind)).toEqual(['setWatchToken', 'setWatchToken']);
  });
});
