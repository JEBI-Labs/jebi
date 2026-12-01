import { describe, it, expect } from 'vitest';
import { approveLine } from '../src/app/_components/RunnableCard';

describe('approveLine (the card note before the wallet opens)', () => {
  it('is short but always names the token and whom it is approved to', () => {
    expect(approveLine([{ symbol: 'WETH', spender: '0x7e05b723abf92141474b7cf6d54c4447828c6f65', spenderName: 'JEBI router' }]))
      .toBe('Approve WETH → JEBI router 0x7e05…6f65');
    expect(approveLine([
      { symbol: 'mBTC', spender: '0xa4dbafffbcbcfeaf5938640487ddcb1eff963162', spenderName: 'Quadrix Finance' },
      { symbol: 'mWC', spender: '0xa4dbafffbcbcfeaf5938640487ddcb1eff963162', spenderName: 'Quadrix Finance' },
    ])).toBe('Approve mBTC → Quadrix Finance 0xa4db…3162, mWC → Quadrix Finance 0xa4db…3162');
    expect(approveLine(undefined)).toBeNull();
  });
});
