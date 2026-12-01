export type MoiStanding = { account: string; rank: number | null; points: number };

export const RANK_CARD_SIZE = { width: 1200, height: 630 };

export function formatMoiRank(rank: MoiStanding["rank"]) {
  return rank === null ? "Unranked" : `#${rank.toLocaleString("en-US")}`;
}

export function rankPath(account: string) {
  return `/points/rank/${account.toLowerCase()}`;
}
