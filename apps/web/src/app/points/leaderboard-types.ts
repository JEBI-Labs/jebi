import type { MoiBadge, SeasonStanding } from "./reward-types";

export type LeaderboardScope = "all" | "genesis";

export type LeaderboardPage = {
  leaderboard: SeasonStanding[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
};

export type LeaderboardResponse = LeaderboardPage & { badges?: Record<string, MoiBadge[]> };
