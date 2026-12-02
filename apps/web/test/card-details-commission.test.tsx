/** The card's Commission row: a promised commission, and one that applies to some picks only. */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CallGetResponse } from '@jebi/core';
import { CardDetails } from '../src/app/_components/CardDetails';

const ROUTER = '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const;
const meta = {
  icon: 'https://x.test/i.png', title: 'T', description: 'D', label: 'Swap', links: { calls: [] },
  creator: { address: '0x1111111111111111111111111111111111111111', dojang: { verified: true, source: 'upbit' }, signed: false },
  stages: [], stage: 0, chainId: 91342, trust: { dojang: { verified: true, source: 'upbit' }, blocksVerified: true },
} as unknown as CallGetResponse;
const text = (m: CallGetResponse) => renderToStaticMarkup(<CardDetails shortId="mix12345" meta={m} />).replace(/<[^>]+>/g, '');

describe('CardDetails commission row', () => {
  it('a runner-picked block routed for some picks only says so before the pick', () => {
    expect(text({ ...meta, commissionOnSome: { bps: 100, router: ROUTER, symbol: 'WETH', inclusive: false } }))
      .toContain('Commission1% on some tokens only, on top of the WETH spent, 70% of it to the creator');
    expect(text({ ...meta, commissionOnSome: { bps: 100, router: ROUTER, symbol: 'WETH', inclusive: true } }))
      .toContain('Commission1% on some tokens only, included in the WETH spent, 70% of it to the creator');
  });

  it('a routed block keeps its row; no routing at all has none', () => {
    expect(text({ ...meta, commission: { bps: 100, router: ROUTER, symbol: 'WETH', inclusive: true } }))
      .toContain('Commission1% included in the WETH spent, 70% of it to the creator');
    expect(text(meta)).not.toContain('Commission');
  });
});
