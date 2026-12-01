import { isAddress } from "viem";
import { prisma } from "./db";
import type { MoiStanding } from "@/app/points/rank-card";

export async function readMoiStanding(account: string): Promise<MoiStanding | null> {
  if (!isAddress(account, { strict: false })) return null;

  const normalized = account.toLowerCase();

  // Use the same ordering as the public leaderboard, with no top-20 cutoff.
  const [row] = await prisma.$queryRaw<{ rank: bigint; points: bigint }[]>`
    WITH totals AS (
      SELECT account, SUM(points) AS points
      FROM "PointEvent"
      GROUP BY account
    ), standings AS (
      SELECT account, points, ROW_NUMBER() OVER (ORDER BY points DESC, account ASC) AS rank
      FROM totals
    )
    SELECT points, rank
    FROM standings
    WHERE account = ${normalized}
  `;
  return {
    account: normalized,
    rank: row && row.points > 0n ? Number(row.rank) : null,
    points: Number(row?.points ?? 0n),
  };
}
