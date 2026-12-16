import type { CallGetResponse } from './types';

/**
 * A step a runner may skip: any stage of a multi-stage card that has a stage after it (a bridge
 * when ETH is already on GIWA, a wrap when WETH is already in the wallet, …). The last stage and a
 * single-block card offer no skip. Skipping sends nothing and earns no points for that step.
 */
export function skippableStage(meta: Pick<CallGetResponse, 'stages' | 'stage'>): { next: number; chainId: number; bridge: boolean } | null {
  const stages = meta.stages ?? [];
  const i = meta.stage ?? 0;
  const cur = stages[i];
  const nxt = stages[i + 1];
  if (!cur || !nxt) return null;
  return { next: i + 1, chainId: nxt.chainId, bridge: cur.category === 'bridge' };
}
