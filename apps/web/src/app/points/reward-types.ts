import type { Address, Hex } from "viem";

export const GENESIS_SEASON_ID = "genesis";
export const GENESIS_REWARD_LIMIT = 1000;
export const GENESIS_MIN_RUN_DAYS = 2;
export const GENESIS_MIN_CARD_USERS = 2;
export const COMMUNITY_PICK_USERS = 5;

export const BADGE_LABELS = {
  firstFlight: "First Flight",
  cardMaker: "Card Maker",
  top100: "Genesis Top 100",
  top10: "Genesis Top 10",
} as const;

export type MoiBadge = keyof typeof BADGE_LABELS;

export type SeasonStanding = {
  rank: number;
  account: string;
  points: number;
};

export type GenesisRewards = {
  season: {
    phase: "open" | "review" | "final";
    startsAt: string;
    closedAt: string | null;
    reviewUntil: string | null;
    claimDeadline: string | null;
  };
  leaderboard: SeasonStanding[];
  me: {
    rank: number | null;
    points: number;
    runDays: number;
    cardUsers: number;
    linkedX: boolean;
    badges: MoiBadge[];
    claim: { contract: Address; root: Hex; proof: Hex[]; windowClosed: boolean } | null;
  } | null;
};
