import type { CallGetResponse } from './types';

/**
 * A bridge step a runner may skip: the current stage is a bridge block and the card goes on to a
 * stage on another chain. Someone who already holds funds there (e.g. ETH on GIWA) can jump to the
 * next stage instead of bridging. Skipping sends nothing and earns no points for the bridge step.
 */
export function skippableBridge(meta: Pick<CallGetResponse, 'stages' | 'stage'>): { next: number; chainId: number } | null {
  const stages = meta.stages ?? [];
  const i = meta.stage ?? 0;
  const cur = stages[i];
  const nxt = stages[i + 1];
  if (!cur || !nxt || cur.category !== 'bridge' || cur.chainId === nxt.chainId) return null;
  return { next: i + 1, chainId: nxt.chainId };
}
