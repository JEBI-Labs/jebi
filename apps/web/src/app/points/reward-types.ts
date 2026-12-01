export const GENESIS_SEASON_ID = "genesis";
export const GENESIS_REWARD_LIMIT = 1000;
export const GENESIS_DRAW_LIMIT = 100;
export const GENESIS_MIN_RUN_DAYS = 2;
export const GENESIS_MIN_CARD_USERS = 2;
export const COMMUNITY_PICK_USERS = 5;

export const BADGE_LABELS = {
  firstFlight: "First Flight",
  cardMaker: "Card Maker",
  top100: "Genesis Top 100",
  top10: "Genesis Top 10",
  rankedSbt: "Ranked SBT",
  drawSbt: "Community SBT",
  communityPick: "Community Pick",
} as const;

export type MoiBadge = keyof typeof BADGE_LABELS;
export type AwardKind = "ranked" | "draw";

export type SeasonStanding = {
  rank: number;
  account: string;
  points: number;
};

export type GenesisRewards = {
  season: {
    phase: "open" | "drawing" | "final";
    startsAt: string;
    closedAt: string | null;
  };
  leaderboard: SeasonStanding[];
  draw: { round: number; candidateCount: number; settled: boolean } | null;
  me: {
    rank: number | null;
    points: number;
    runDays: number;
    cardUsers: number;
    linkedX: boolean;
    drawEligible: boolean;
    badges: MoiBadge[];
    award: { kind: AwardKind; position: number; awardedAt: string } | null;
  } | null;
};
