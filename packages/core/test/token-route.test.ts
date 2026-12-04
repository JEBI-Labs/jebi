import { describe, it, expect } from 'vitest';
import { decodeFunctionData, parseAbi, parseEther } from 'viem';
import {
  isTokenRouted, routeTokenTx, isRouted, cardIdOf, parseRouterConfig, JEBI_ROUTER_V2_ABI,
} from '../src/router';
import { blockRegistry } from '../src/registry';
import { buildBlockTx, buildBlockApprovals, resolveTokenRoute, validateBlockDef, type BlockDef } from '../src/blocks';
import { PARTNER_ADDRESSES, AMMORA_ROUTED_CURVES } from '../src/blocks.seed';

const A = '0x1111111111111111111111111111111111111111' as const;
const C = '0x3333333333333333333333333333333333333333' as const;
const V2 = { address: '0x752Ca93f6F5EfC7B9465322D5d167a4AEb96094b' as const, feeBps: 100 };
const SDOG = '0x9dfC7ee2Fb3c999C41AfBACDA1adc37654197EA5' as const;
const APPROVE = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);
const get = (id: string) => blockRegistry.get(id)!;

describe('tokenRoute in the seed', () => {
  it('declares token routing exactly for the blocks proven through the deployed router', () => {
    const routed = blockRegistry.blocks.filter((b) => b.tokenRoute).map((b) => b.id).sort();
    expect(routed).toEqual(['ammora.curve.buy', 'ammora.swap.buy', 'ammora.tamm.buy', 'giwater.earn.deposit', 'giwater.sentusd.deposit', 'giwater.yzsyrup.deposit', 'pabal.agent.buy-hblmp', 'pabal.agent.buy-ibn', 'sae.launchpad.buy']);
    // ETH routing is untouched by it.
    for (const id of routed) expect(get(id).routable).toBe(false);
  });

  it('isTokenRouted needs JEBI_ROUTER_V2, GIWA, and (for Ammora) a whitelisted curve', () => {
    expect(isTokenRouted(get('sae.launchpad.buy'), undefined)).toBe(false);
    expect(isTokenRouted(get('sae.launchpad.buy'), V2)).toBe(true);
    expect(isTokenRouted(get('giwater.earn.deposit'), V2)).toBe(true);
    expect(isTokenRouted(get('giwater.sentusd.deposit'), V2)).toBe(true);
    expect(isTokenRouted(get('giwater.yzsyrup.deposit'), V2)).toBe(true);
    expect(isTokenRouted(get('jebi.nft.mint'), V2)).toBe(false);
    expect(isTokenRouted(get('quadrix.qduo.create'), V2)).toBe(false);
    expect(isTokenRouted({ ...get('sae.launchpad.buy'), chainId: 11155111 }, V2)).toBe(false);
    const ammora = get('ammora.curve.buy');
    expect(isTokenRouted(ammora, V2)).toBe(false); // no creator params → cannot tell
    expect(isTokenRouted(ammora, V2, { curve: AMMORA_ROUTED_CURVES[0] })).toBe(true);
    expect(isTokenRouted(ammora, V2, { curve: AMMORA_ROUTED_CURVES[0].toLowerCase() })).toBe(true);
    expect(isTokenRouted(ammora, V2, { curve: C })).toBe(false);
    expect(isTokenRouted(ammora, V2, { curve: 'nope' })).toBe(false);
    // The V1 (ETH) predicate never picks these blocks up.
    expect(isRouted(get('sae.launchpad.buy'), V2)).toBe(false);
  });

  it('parseRouterConfig names the env var it parses', () => {
    expect(parseRouterConfig(undefined, '100', 'JEBI_ROUTER_V2')).toBeUndefined();
    expect(() => parseRouterConfig('0x12', undefined, 'JEBI_ROUTER_V2')).toThrow('invalid JEBI_ROUTER_V2');
  });
});

describe('resolveTokenRoute + routeTokenTx', () => {
  const ctx = (creatorParams: Record<string, string>, userParams: Record<string, string>) =>
    ({ creatorParams, userParams, account: A, creator: C, now: 1000n });

  it('SAE buy: routeToken(launchpad, buy(...), tETH, amount, [token], creator, cardId, maxFeeBps) + approve(router, amount+fee)', () => {
    const block = get('sae.launchpad.buy');
    const c = { ...ctx({ token: SDOG }, { amount: '0.01' }), quotes: { minTokensOut: 5n } };
    const direct = buildBlockTx(block, c);
    const r = resolveTokenRoute(block, c)!;
    expect(r).toEqual({ tokenIn: PARTNER_ADDRESSES.saeTestEth, symbol: 'tETH', amount: parseEther('0.01'), decimals: 18, sweep: [SDOG] });
    const cardId = cardIdOf('card1');
    const out = routeTokenTx(direct, { router: V2, creator: C, cardId, tokenIn: r.tokenIn, amount: r.amount, sweep: r.sweep });
    expect(out.fee).toBe(parseEther('0.0001'));
    expect(out.total).toBe(parseEther('0.0101'));
    expect(out.transaction.to).toBe(V2.address);
    expect(out.transaction.value).toBe('0');
    const d = decodeFunctionData({ abi: JEBI_ROUTER_V2_ABI, data: out.transaction.data });
    expect(d.functionName).toBe('routeToken');
    expect(d.args).toEqual([direct.to, direct.data, PARTNER_ADDRESSES.saeTestEth, parseEther('0.01'), [SDOG], C, cardId, V2.feeBps]);
    expect(out.approval.to).toBe(PARTNER_ADDRESSES.saeTestEth);
    const a = decodeFunctionData({ abi: APPROVE, data: out.approval.data });
    expect(a.args).toEqual([V2.address, parseEther('0.0101')]);
  });

  it('Giwater deposit: 6-decimal amount, no sweep', () => {
    const block = get('giwater.earn.deposit');
    const c = ctx({}, { amount: '12.5' });
    const r = resolveTokenRoute(block, c)!;
    expect(r.amount).toBe(12_500_000n);
    expect(r.decimals).toBe(6);
    expect(r.sweep).toEqual([]);
    const out = routeTokenTx(buildBlockTx(block, c), { router: V2, creator: C, cardId: cardIdOf('x'), ...r });
    expect(out.fee).toBe(125_000n);
    expect(out.total).toBe(12_625_000n);
  });

  it('keeps the ETH fee rule for an ETH leg', () => {
    const out = routeTokenTx({ to: C, data: '0x12345678', value: parseEther('1').toString(), chainId: 91342 }, {
      router: V2, creator: C, cardId: cardIdOf('x'), tokenIn: PARTNER_ADDRESSES.weth, amount: 1000n, sweep: [],
    });
    expect(out.transaction.value).toBe(parseEther('1.01').toString());
    expect(out.ethFee).toBe(parseEther('0.01'));
  });

  it('is undefined for a block without tokenRoute, and the direct approvals are unchanged', () => {
    expect(resolveTokenRoute(get('jebi.nft.mint'), ctx({}, {}))).toBeUndefined();
    const ap = buildBlockApprovals(get('giwater.earn.deposit'), ctx({}, { amount: '1' }));
    expect(decodeFunctionData({ abi: APPROVE, data: ap[0].data }).args).toEqual([PARTNER_ADDRESSES.giwaterEarnUsd, 1_000_000n]);
  });
});

describe('tokenRoute validation', () => {
  const base = get('giwater.earn.deposit');
  const bad = (tokenRoute: unknown, msg: string, extra: Partial<BlockDef> = {}) =>
    expect(() => validateBlockDef({ ...base, ...extra, tokenRoute } as BlockDef)).toThrow(msg);

  it('rejects malformed token routes', () => {
    bad({ tokenIn: '0x12', symbol: 'X', amountParam: 'amount' }, 'tokenIn must be an address');
    bad({ tokenIn: A, symbol: '', amountParam: 'amount' }, 'symbol is required');
    bad({ tokenIn: A, symbol: 'X' }, 'exactly one of amountParam or amount');
    bad({ tokenIn: A, symbol: 'X', amountParam: 'amount', amount: '1' }, 'exactly one of amountParam or amount');
    bad({ tokenIn: A, symbol: 'X', amount: '0' }, 'positive raw integer');
    bad({ tokenIn: A, symbol: 'X', amountParam: 'nope' }, 'must name a numeric param');
    bad({ tokenIn: PARTNER_ADDRESSES.giwaterMockUsdc, symbol: 'X', amountParam: 'amount', sweep: [{ param: 'amount' }] }, 'must name a creator address param');
    bad({ tokenIn: PARTNER_ADDRESSES.giwaterMockUsdc, symbol: 'X', amountParam: 'amount', sweep: Array(9).fill(A) }, 'at most 8');
    bad({ tokenIn: PARTNER_ADDRESSES.giwaterMockUsdc, symbol: 'X', amountParam: 'amount', onlyTargets: [] }, 'onlyTargets');
    bad({ tokenIn: PARTNER_ADDRESSES.giwaterMockUsdc, symbol: 'X', amountParam: 'amount', pullsWithoutAllowance: 'yes' }, 'pullsWithoutAllowance must be a boolean');
    // Approving another token than tokenIn would not help a routed call.
    bad({ tokenIn: A, symbol: 'X', amountParam: 'amount' }, 'may only approve tokenIn');
    bad({ tokenIn: A, symbol: 'X', amountParam: 'amount' }, 'builtin blocks cannot be token-routed', { ...get('jebi.names.claim'), approvals: undefined });
  });
});
