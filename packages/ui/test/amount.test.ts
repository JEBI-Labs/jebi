import { describe, it, expect } from 'vitest';
import { PARTNER_ADDRESSES, type CallGetResponse } from '@jebi/core';
import {
  amountFieldOf, amountPresets, formatAmount, formatBalance, formatTotal, gasHeadroom, includedFeeOf, labelUnit, maxAmount, parseAmount, totalOf,
} from '../src/amount';

const base = {
  icon: '', title: 't', description: '', label: 'Deposit',
  creator: { address: '0x1111111111111111111111111111111111111111' as const, dojang: { verified: true, source: 'upbit' as const } },
};
const stage = (blockId: string | null, chainId = 91342) => ({
  index: 0, total: 1, blockId, blockName: 'b', projectName: 'P', projectVerified: true, chainId, label: 'x', routed: true,
});
const amountParam = { name: 'amount', label: 'Amount (USDC)', required: true };
const router = '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const;

function metaOf(blockId: string | null, extra: Partial<CallGetResponse> = {}, label = 'Amount (USDC)'): CallGetResponse {
  return {
    ...base, stages: [stage(blockId)], stage: 0,
    links: { calls: [{ href: '/x', label: 'Deposit', parameters: [{ ...amountParam, label }] }] },
    ...extra,
  } as CallGetResponse;
}

describe('amountFieldOf', () => {
  it('reads a token-routed amount from the block: unit, decimals, token and the included fee', () => {
    const meta = metaOf('giwater.earn.deposit', {
      commission: { bps: 100, router, token: PARTNER_ADDRESSES.giwaterMockUsdc, symbol: 'USDC' },
    });
    const f = amountFieldOf(meta, 0, amountParam)!;
    expect(f.unit).toBe('USDC');
    expect(f.decimals).toBe(6);
    expect(f.native).toBe(false);
    expect(f.asset).toEqual({ chainId: 91342, token: PARTNER_ADDRESSES.giwaterMockUsdc });
    expect(f.fee).toEqual({ bps: 100, mode: 'token' });
  });

  it('reads the ETH sent with a call as a native amount, with the ETH commission when routed', () => {
    const meta = metaOf('jebi.eth.transfer', { commission: { bps: 100, router } }, 'Amount (ETH)');
    const f = amountFieldOf(meta, 0, { name: 'amount', label: 'Amount (ETH)' })!;
    expect(f).toMatchObject({ unit: 'ETH', decimals: 18, native: true, asset: { chainId: 91342 }, fee: { bps: 100, mode: 'eth' } });
  });

  it('carries no fee when the card has no commission', () => {
    const f = amountFieldOf(metaOf('giwater.earn.deposit'), 0, amountParam)!;
    expect(f.fee).toBeUndefined();
  });

  it('does not treat a name or an address as an amount', () => {
    const meta = metaOf('jebi.names.claim');
    expect(amountFieldOf(meta, 0, { name: 'name', label: 'Your name (a-z, 0-9, -)' })).toBeNull();
  });

  it('falls back to the label unit for a legacy stage', () => {
    const meta = metaOf(null, {}, 'Amount (ETH)');
    expect(amountFieldOf(meta, 0, { name: 'amount', label: 'Amount (ETH)' })).toMatchObject({ unit: 'ETH', native: true });
    expect(amountFieldOf(meta, 0, { name: 'recipient', label: 'Recipient' })).toBeNull();
  });

  it('uses the stage chain for the balance (a Sepolia bridge deposit)', () => {
    const meta = { ...metaOf('giwa.bridge.deposit-eth'), stages: [stage('giwa.bridge.deposit-eth', 11155111)] } as CallGetResponse;
    expect(amountFieldOf(meta, 0, { name: 'amount', label: 'Amount (ETH)' })!.asset).toEqual({ chainId: 11155111 });
  });
});

describe('amount parsing and formatting', () => {
  it('parses positive decimals within the unit, rejects the rest', () => {
    expect(parseAmount('50', 6)).toBe(50_000_000n);
    expect(parseAmount('0.5', 18)).toBe(500_000_000_000_000_000n);
    expect(parseAmount('.5', 6)).toBe(500_000n);
    expect(parseAmount('1.', 6)).toBe(1_000_000n);
    expect(parseAmount('0', 6)).toBeNull();
    expect(parseAmount('', 6)).toBeNull();
    expect(parseAmount('1.0000001', 6)).toBeNull();
    expect(parseAmount('abc', 6)).toBeNull();
    expect(parseAmount('1e3', 6)).toBeNull();
  });

  it('formats totals with the unit and balances to four decimals', () => {
    expect(formatTotal(50_500_000n, { decimals: 6, unit: 'USDC' })).toBe('50.5 USDC');
    expect(formatTotal(1_010_000_000_000_000n, { decimals: 18, unit: 'ETH' })).toBe('0.00101 ETH');
    expect(formatTotal(123_456_789_123n, { decimals: 18, unit: 'ETH' })).toBe('~0.00000012 ETH');
    expect(formatBalance(240_000_000n, 6)).toBe('240');
    expect(formatBalance(1_234_567_890_000_000_000n, 18)).toBe('1.2345');
    expect(formatBalance(12_000_000_000_000n, 18)).toBe('0.000012');
    expect(formatAmount(0n, 6)).toBe('0');
  });

  it('the typed amount is the total: the commission is included, with the router rounding', () => {
    expect(totalOf(50_000_000n, { fee: { bps: 100, mode: 'token' } })).toBe(50_000_000n);
    expect(totalOf(7n, {})).toBe(7n);
    expect(includedFeeOf(50_000_000n, { fee: { bps: 100, mode: 'token' } })).toBe(495_050n);
    expect(includedFeeOf(1n, { fee: { bps: 100, mode: 'token' } })).toBe(0n); // too small to carry a fee
    expect(includedFeeOf(1_000_000_000_000_000n, { fee: { bps: 100, mode: 'eth' } })).toBe(9_900_990_099_009n);
    expect(includedFeeOf(7n, {})).toBe(0n);
  });

  it('reads the unit from a label', () => {
    expect(labelUnit('Amount (USDC)')).toBe('USDC');
    expect(labelUnit('qDUO shares to cash out')).toBe('qDUO');
    expect(labelUnit('Amount to send')).toBeNull();
    expect(labelUnit('Your name (a-z, 0-9, -)')).toBeNull();
  });
});

describe('amountPresets', () => {
  it('picks presets by unit and decimals', () => {
    expect(amountPresets({ unit: 'ETH', decimals: 18, native: true })).toEqual(['0.001', '0.005', '0.01']);
    expect(amountPresets({ unit: 'WETH', decimals: 18, native: false })).toEqual(['0.001', '0.005', '0.01']);
    expect(amountPresets({ unit: 'tETH', decimals: 18, native: false })).toEqual(['0.001', '0.005', '0.01']);
    expect(amountPresets({ unit: 'USDC', decimals: 6, native: false })).toEqual(['10', '50', '100']);
    expect(amountPresets({ unit: 'DAI', decimals: 18, native: false })).toEqual(['10', '50', '100']);
    expect(amountPresets({ unit: null, decimals: 6, native: false })).toEqual(['10', '50', '100']);
    expect(amountPresets({ unit: 'mBTC', decimals: 18, native: false })).toEqual(['1', '10', '100']);
    expect(amountPresets({ unit: null, decimals: 18, native: false })).toEqual(['1', '10', '100']);
  });
});

describe('maxAmount', () => {
  it('a token without commission: the whole balance, to the last unit', () => {
    expect(maxAmount(240_123_456n, { decimals: 6, native: false })).toBe(240_123_456n);
  });

  it('a token with a commission: still the whole balance (the fee comes out of it)', () => {
    const field = { decimals: 6, native: false, fee: { bps: 100, mode: 'token' as const } };
    for (const balance of [240_000_000n, 1n, 101n, 999_999n, 123_456_789n]) expect(maxAmount(balance, field)).toBe(balance);
    expect(maxAmount(1_000_000_000_000_000n, { decimals: 18, native: false, fee: { bps: 100, mode: 'token' } })).toBe(1_000_000_000_000_000n);
  });

  it('native ETH leaves gas headroom only (the commission is included), cut to 4 decimals', () => {
    const field = { decimals: 18, native: true, asset: { chainId: 91342 }, fee: { bps: 100, mode: 'eth' as const } };
    const balance = 10_000_000_000_000_000n; // 0.01
    const max = maxAmount(balance, field)!;
    expect(totalOf(max, field) + gasHeadroom(91342)).toBeLessThanOrEqual(balance);
    expect(max % 100_000_000_000_000n).toBe(0n);
    expect(formatAmount(max, 18)).toBe('0.0098');
  });

  it('nothing to spend: no Max', () => {
    expect(maxAmount(100n, { decimals: 18, native: true, asset: { chainId: 91342 } })).toBeNull();
    expect(maxAmount(0n, { decimals: 6, native: false })).toBeNull();
  });

  it('Sepolia keeps more gas back than GIWA', () => {
    expect(gasHeadroom(11155111)).toBeGreaterThan(gasHeadroom(91342));
  });
});
