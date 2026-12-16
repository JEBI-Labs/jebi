import { describe, expect, it } from 'vitest';
import { skippableStage, type StageSummary } from '../src';

const st = (i: number, chainId: number, category?: string): StageSummary => ({
  index: i, total: 2, blockId: `b${i}`, blockName: 'B', category, projectName: 'P', projectVerified: true, chainId, label: `S${i}`, routed: false,
});

describe('skippableStage', () => {
  it('offers the next stage for any step with one after it, and flags a bridge', () => {
    expect(skippableStage({ stage: 0, stages: [st(0, 11155111, 'bridge'), st(1, 91342, 'swap')] })).toEqual({ next: 1, chainId: 91342, bridge: true });
    expect(skippableStage({ stage: 0, stages: [st(0, 91342, 'swap'), st(1, 91342, 'swap')] })).toEqual({ next: 1, chainId: 91342, bridge: false });
    expect(skippableStage({ stage: 1, stages: [st(0, 91342), st(1, 91342), st(2, 91342)] })).toEqual({ next: 2, chainId: 91342, bridge: false });
  });
  it('never on the last stage or a single-block card', () => {
    expect(skippableStage({ stage: 1, stages: [st(0, 91342, 'swap'), st(1, 11155111, 'bridge')] })).toBeNull();
    expect(skippableStage({ stage: 0, stages: [st(0, 91342, 'swap')] })).toBeNull();
    expect(skippableStage({ stage: 0 })).toBeNull();
  });
});
