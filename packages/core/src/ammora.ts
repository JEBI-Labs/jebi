/**
 * Live pre-checks for the Ammora blocks, run by the card server before it hands out a transaction,
 * so a call that the contract would reject shows a plain message on the card instead of failing in
 * the wallet (after the user already approved a token).
 *
 *  - `ammora.curve.buy`: the curve must be trading. ALCSegmentedPoolV4.status():
 *    0 Pending, 1 Trading, 2 ReadyToMigrate, 3 Migrated, 4 PendingBlock; swaps revert unless 1.
 *  - `ammora.tamm.buy`: the tAMM pool must be active (ARLCompoundingPoolV4.isActive()).
 *  - `ammora.tamm.stake`: the staking contract's own admission rules (the same reads ammora.org
 *    makes): not excluded, deposits not paused, period not ended, admission not revoked, and the
 *    wallet admitted (identity.eligible). Non-admitted wallets revert with 0xb4fa3fb3 on chain.
 *
 * Fail-open: if the chain cannot be read, the check returns null and the wallet's own simulation
 * stays the backstop. Only a definite answer from the chain blocks the call.
 */
import { parseAbi } from 'viem';
import type { BlockDef } from './blocks';
import { PARTNER_ADDRESSES } from './blocks.seed';

export const AMMORA_CURVE_ABI = parseAbi(['function status() view returns (uint8)']);
export const AMMORA_STAKING_ABI = parseAbi([
  'function excluded(address) view returns (bool)',
  'function depositsPaused() view returns (bool)',
  'function periodEnd() view returns (uint64)',
]);
export const AMMORA_POOL_ABI = parseAbi(['function isActive() view returns (bool)']);
export const AMMORA_IDENTITY_ABI = parseAbi([
  'function eligible(address) view returns (bool)',
  'function revoked(address) view returns (bool)',
]);

/** ALCSegmentedPoolV4.Status values. */
export const AMMORA_CURVE_STATUS = { pending: 0, trading: 1, readyToMigrate: 2, migrated: 3, pendingBlock: 4 } as const;

export const AMMORA_MESSAGES = {
  curveLeft: 'This token has left its launch curve (it reached its target and is moving to a regular pool), so it can no longer be bought with this card. Trade it on Ammora, or ask the card creator for a card with another token.',
  curveNotOpen: 'This token\'s launch curve is not open for trading yet. Try again later.',
  poolInactive: 'Ammora\'s tAMM pool is not trading right now (it may be moving to new liquidity). Try again later, or buy tAMM on ammora.org.',
  stakeNotAdmitted: 'This wallet is not admitted to Ammora staking yet. Sign up for Season 2 staking on ammora.org with this wallet first, then come back to this card.',
  stakeExcluded: 'This wallet is excluded from Ammora staking.',
  stakeRevoked: 'Ammora staking is not available for this wallet.',
  stakePaused: 'Ammora has paused staking deposits for now. Try again later.',
  stakeEnded: 'The Ammora staking period has ended.',
} as const;

/** The subset of a viem PublicClient the checks need. */
export interface PrecheckClient {
  readContract(args: { address: `0x${string}`; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] }): Promise<unknown>;
}

export interface PrecheckInput {
  block: Pick<BlockDef, 'id'>;
  /** The resolved call target (the picked curve for a curve buy). */
  target: `0x${string}`;
  /** The executing wallet. */
  account: `0x${string}`;
  /** Unix seconds; defaults to now. */
  now?: number;
}

/** Message for a curve status, or null when it is trading. */
export function curveStatusMessage(status: number): string | null {
  if (status === AMMORA_CURVE_STATUS.trading) return null;
  if (status === AMMORA_CURVE_STATUS.pending || status === AMMORA_CURVE_STATUS.pendingBlock) return AMMORA_MESSAGES.curveNotOpen;
  return AMMORA_MESSAGES.curveLeft;
}

/** Null when the call may go ahead (or the chain could not be read); otherwise the card's message. */
export async function ammoraPrecheck(client: PrecheckClient, input: PrecheckInput): Promise<string | null> {
  try {
    if (input.block.id === 'ammora.curve.buy' || input.block.id === 'ammora.swap.buy') {
      const status = await client.readContract({ address: input.target, abi: AMMORA_CURVE_ABI, functionName: 'status' });
      return curveStatusMessage(Number(status));
    }
    if (input.block.id === 'ammora.tamm.buy') {
      const active = await client.readContract({ address: input.target, abi: AMMORA_POOL_ABI, functionName: 'isActive' });
      return active === false ? AMMORA_MESSAGES.poolInactive : null;
    }
    if (input.block.id === 'ammora.tamm.stake') {
      const staking = PARTNER_ADDRESSES.ammoraStaking as `0x${string}`;
      const identity = PARTNER_ADDRESSES.ammoraIdentity as `0x${string}`;
      const [excluded, paused, periodEnd, revoked, eligible] = await Promise.all([
        client.readContract({ address: staking, abi: AMMORA_STAKING_ABI, functionName: 'excluded', args: [input.account] }),
        client.readContract({ address: staking, abi: AMMORA_STAKING_ABI, functionName: 'depositsPaused' }),
        client.readContract({ address: staking, abi: AMMORA_STAKING_ABI, functionName: 'periodEnd' }),
        client.readContract({ address: identity, abi: AMMORA_IDENTITY_ABI, functionName: 'revoked', args: [input.account] }),
        client.readContract({ address: identity, abi: AMMORA_IDENTITY_ABI, functionName: 'eligible', args: [input.account] }),
      ]);
      const now = input.now ?? Math.floor(Date.now() / 1000);
      if (excluded === true) return AMMORA_MESSAGES.stakeExcluded;
      if (revoked === true) return AMMORA_MESSAGES.stakeRevoked;
      if (paused === true) return AMMORA_MESSAGES.stakePaused;
      if (typeof periodEnd === 'bigint' && periodEnd > 0n && BigInt(now) >= periodEnd) return AMMORA_MESSAGES.stakeEnded;
      if (eligible === false) return AMMORA_MESSAGES.stakeNotAdmitted;
      return null;
    }
  } catch {
    return null;
  }
  return null;
}

/** True when `ammoraPrecheck` has something to check for this block. */
export function hasAmmoraPrecheck(block: Pick<BlockDef, 'id'>): boolean {
  return ['ammora.curve.buy', 'ammora.swap.buy', 'ammora.tamm.buy', 'ammora.tamm.stake'].includes(block.id);
}
