import { describe, expect, it } from 'vitest';
import { skippableBridge, type StageSummary } from '../src';

const st = (i: number, chainId: number, category?: string): StageSummary => ({
  index: i, total: 2, blockId: `b${i}`, blockName: 'B', category, projectName: 'P', projectVerified: true, chainId, label: `S${i}`, routed: false,
});

describe('skippableBridge', () => {
  it('offers the next stage when a bridge leads to another chain', () => {
    expect(skippableBridge({ stage: 0, stages: [st(0, 11155111, 'bridge'), st(1, 91342, 'swap')] })).toEqual({ next: 1, chainId: 91342 });
  });
  it('never on a non-bridge stage, the last stage, or a same-chain step', () => {
    expect(skippableBridge({ stage: 0, stages: [st(0, 91342, 'swap'), st(1, 91342, 'swap')] })).toBeNull();
    expect(skippableBridge({ stage: 1, stages: [st(0, 91342, 'swap'), st(1, 11155111, 'bridge')] })).toBeNull();
    expect(skippableBridge({ stage: 0, stages: [st(0, 91342, 'bridge'), st(1, 91342, 'swap')] })).toBeNull();
    expect(skippableBridge({ stage: 0, stages: [st(0, 11155111), st(1, 91342)] })).toBeNull();
  });
});
