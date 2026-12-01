import { isAddress } from "viem";
import { prisma } from "./db";
import type { MoiStanding } from "@/app/points/rank-card";

export async function readMoiStanding(account: string): Promise<MoiStanding | null> {
  if (!isAddress(account, { strict: false })) return null;

  // Use the same ordering as the public leaderboard, with no top-20 cutoff.
  const [row] = await prisma.$queryRaw<{ account: string; rank: bigint; points: bigint }[]>`
    WITH totals AS (
      SELECT account, SUM(points) AS points
      FROM "PointEvent"
      GROUP BY account
    ), standings AS (
      SELECT account, points, ROW_NUMBER() OVER (ORDER BY points DESC, account ASC) AS rank
      FROM totals
    )
    SELECT account, points, rank
    FROM standings
    WHERE account = ${account.toLowerCase()} AND points > 0
  `;
  return row ? { account: row.account, rank: Number(row.rank), points: Number(row.points) } : null;
}
