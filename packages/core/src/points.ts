/** MOI points — the single source of truth for point values and ledger reasons. */
export const MOI_POINTS = {
  /** Credited to the wallet that executed a card's call (once per tx, verified on chain). */
  execute: 10,
  /** Credited to the card creator when someone else executes their card (once per tx). */
  creatorExecute: 5,
  /**
   * Credited to the creator once per card, on the card's FIRST verified execution by someone other
   * than the creator (web audit M-1: publishing alone earns nothing, so it cannot be farmed).
   */
  cardCreate: 20,
} as const;

export const POINT_REASONS = {
  execute: 'execute',
  creatorExecute: 'creator_execute',
  cardCreate: 'card_create',
  referralInviter: 'referral_inviter',
  referralInvitee: 'referral_invitee',
} as const;

export type PointReason = (typeof POINT_REASONS)[keyof typeof POINT_REASONS];

export const MOI_PROGRAM = { dailyRuns: 1, weeklyRuns: 3, inviterBonus: 20, inviteeBonus: 10, walletOnlyReferralLimit: 5 } as const;
