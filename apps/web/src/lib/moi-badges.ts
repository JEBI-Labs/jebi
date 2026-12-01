import { POINT_REASONS } from "@jebi/core";
import { GENESIS_SEASON_ID, type MoiBadge } from "@/app/points/reward-types";
import { prisma } from "./db";

export async function readMoiBadges(accounts: string[]): Promise<Record<string, MoiBadge[]>> {
  if (!accounts.length) return {};
  const where = { account: { in: accounts } };
  const [activity, places, awards] = await Promise.all([
    prisma.pointEvent.groupBy({
      where: {
        ...where, points: { gt: 0 },
        reason: { in: [POINT_REASONS.execute, POINT_REASONS.creatorExecute, POINT_REASONS.cardCreate] },
      },
      by: ["account", "reason"],
    }),
    prisma.moiSeasonResult.findMany({ where: { ...where, seasonId: GENESIS_SEASON_ID, rank: { lte: 100 }, season: { finalizedAt: { not: null } } }, select: { account: true, rank: true } }),
    prisma.moiSeasonAward.findMany({ where: { ...where, seasonId: GENESIS_SEASON_ID }, select: { account: true, kind: true } }),
  ]);
  const badgeSets = new Map(accounts.map((account) => [account, new Set<MoiBadge>()]));
  for (const { account, reason } of activity) {
    badgeSets.get(account)?.add(reason === POINT_REASONS.execute ? "firstFlight" : "cardMaker");
  }
  for (const { account, rank } of places) {
    badgeSets.get(account)?.add(rank <= 10 ? "top10" : "top100");
  }
  for (const { account, kind } of awards) {
    badgeSets.get(account)?.add(kind === "ranked" ? "rankedSbt" : "drawSbt");
  }
  const order: MoiBadge[] = ["rankedSbt", "drawSbt", "top10", "top100", "cardMaker", "firstFlight"];
  return Object.fromEntries([...badgeSets].map(([account, badges]) => [account, order.filter((badge) => badges.has(badge))]));
}
