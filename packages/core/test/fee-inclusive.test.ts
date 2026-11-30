import { describe, it, expect } from 'vitest';
import { parseEther, parseUnits } from 'viem';
import {
  amountBeforeFee, splitInclusive, quoteRouterFee, quoteTokenFee, feeInclusiveParams, applyFeeInclusive, FeeInclusiveError,
} from '../src/router';
import { blockRegistry } from '../src/registry';
import { AMMORA_ROUTED_CURVES } from '../src/blocks.seed';
import type { BlockDef } from '../src/blocks';

const R = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
const get = (id: string) => blockRegistry.get(id)!;

describe('amountBeforeFee: the runner types the total, the commission comes out of it', () => {
  it('never lets amount + fee exceed the typed total, with the router rounding, and is the largest such amount', () => {
    for (const mode of ['eth', 'token'] as const) {
      const q = mode === 'eth' ? quoteRouterFee : quoteTokenFee;
      for (const bps of [0, 1, 25, 100, 250, 500]) {
        for (const total of [0n, 1n, 2n, 99n, 100n, 101n, 102n, 999n, 10_000n, 10_101n, 123_456_789n, parseEther('0.001'), parseEther('1.2345')]) {
          const a = amountBeforeFee(total, bps, mode);
          expect(q(a, bps).total).toBeLessThanOrEqual(total);
          expect(q(a + 1n, bps).total).toBeGreaterThan(total);
        }
      }
    }
  });

  it('0.001 WETH typed: the router pulls at most 0.001 and the app may spend ~0.00099', () => {
    const s = splitInclusive(parseEther('0.001'), 100, 'token');
    expect(s.total).toBeLessThanOrEqual(parseEther('0.001'));
    expect(s.amount).toBe(990_099_009_900_990n);
    expect(s.fee).toBe(9_900_990_099_010n); // rounded up, as quoteToken
    expect(s.total).toBe(parseEther('0.001'));
  });

  it('ETH rounds the fee down, so the forwarded amount can be one wei above the floor formula', () => {
    expect(amountBeforeFee(99n, 100, 'eth')).toBe(99n); // fee(99) = 0
    expect(amountBeforeFee(1n, 100, 'eth')).toBe(1n);
    expect(splitInclusive(parseEther('0.001'), 100, 'eth')).toEqual({ amount: 990_099_009_900_991n, fee: 9_900_990_099_009n, total: parseEther('0.001') });
  });

  it('1 unit of a token cannot carry a fee rounded up: 0', () => {
    expect(amountBeforeFee(1n, 100, 'token')).toBe(0n);
    expect(amountBeforeFee(2n, 100, 'token')).toBe(1n); // 1 + ceil(0.01) = 2
  });

  it('6-decimals token: 50 USDC typed spends at most 50 USDC', () => {
    const s = splitInclusive(parseUnits('50', 6), 100, 'token');
    expect(s.amount).toBe(49_504_950n);
    expect(s.fee).toBe(495_050n);
    expect(s.total).toBe(50_000_000n);
  });

  it('no fee: the amount is the total', () => {
    expect(amountBeforeFee(12345n, 0, 'token')).toBe(12345n);
  });
});

describe('feeInclusiveParams: only runner-typed amounts are inclusive', () => {
  it('a routed ETH send (user value) and a token route on a user amount are inclusive', () => {
    expect(feeInclusiveParams(get('jebi.eth.transfer'), R, R, {})).toEqual([{ param: 'amount', mode: 'eth', decimals: 18 }]);
    expect(feeInclusiveParams(get('ammora.curve.buy'), R, R, { curve: AMMORA_ROUTED_CURVES[0] })).toEqual([{ param: 'amount', mode: 'token', decimals: 18 }]);
    expect(feeInclusiveParams(get('giwater.earn.deposit'), R, R, {})).toEqual([{ param: 'amount', mode: 'token', decimals: 6 }]);
  });

  it('nothing is inclusive without a router, for a direct block, or for a fixed / creator-set price', () => {
    expect(feeInclusiveParams(get('jebi.eth.transfer'), undefined, undefined, {})).toEqual([]);
    expect(feeInclusiveParams(get('giwa.weth.wrap'), R, R, {})).toEqual([]);
    const fixed: BlockDef = { ...get('jebi.eth.transfer'), value: { source: 'fixed', wei: '1000' } };
    expect(feeInclusiveParams(fixed, R, R, {})).toEqual([]);
    const creatorPrice: BlockDef = { ...get('jebi.eth.transfer'), value: { source: 'creator', param: 'price', label: 'Price (ETH)', unit: 'ether' } };
    expect(feeInclusiveParams(creatorPrice, R, R, {})).toEqual([]);
    const fixedToken: BlockDef = { ...get('giwater.earn.deposit'), tokenRoute: { ...get('giwater.earn.deposit').tokenRoute!, amountParam: undefined, amount: '1000' } };
    expect(feeInclusiveParams(fixedToken, R, R, {})).toEqual([]);
  });
});

describe('applyFeeInclusive', () => {
  it('rewrites the typed figure to the amount the target gets, exactly', () => {
    const out = applyFeeInclusive({ amount: '0.001', other: 'x' }, [{ param: 'amount', mode: 'token', decimals: 18 }], 100);
    expect(out.userParams).toEqual({ amount: '0.00099009900990099', other: 'x' });
    expect(out.splits[0].typed).toBe(parseEther('0.001'));
    const usdc = applyFeeInclusive({ amount: '50' }, [{ param: 'amount', mode: 'token', decimals: 6 }], 100);
    expect(usdc.userParams.amount).toBe('49.50495');
    const raw = applyFeeInclusive({ amount: '10101' }, [{ param: 'amount', mode: 'token', decimals: 0 }], 100);
    expect(raw.userParams.amount).toBe('10000');
  });

  it('leaves values the builder will reject alone, and refuses a typed amount too small for the fee', () => {
    expect(applyFeeInclusive({ amount: 'abc' }, [{ param: 'amount', mode: 'eth', decimals: 18 }], 100).userParams.amount).toBe('abc');
    expect(applyFeeInclusive({ amount: '1.1234567' }, [{ param: 'amount', mode: 'token', decimals: 6 }], 100).userParams.amount).toBe('1.1234567');
    expect(() => applyFeeInclusive({ amount: '0.000001' }, [{ param: 'amount', mode: 'token', decimals: 6 }], 100)).toThrow(FeeInclusiveError);
  });
});
