export type MoiStanding = { account: string; rank: number; points: number };

export const RANK_CARD_SIZE = { width: 1200, height: 630 };

export function rankPath(account: string) {
  return `/points/rank/${account.toLowerCase()}`;
}
