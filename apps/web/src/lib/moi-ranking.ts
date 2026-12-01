import { Prisma } from "@prisma/client";
import { isAddress } from "viem";
import { prisma } from "./db";
import type { LeaderboardPage } from "@/app/points/leaderboard-types";
import type { MoiStanding } from "@/app/points/rank-card";

const allTimeRanks = Prisma.sql`
  SELECT account, SUM(points) AS points,
    ROW_NUMBER() OVER (ORDER BY SUM(points) DESC, account ASC) AS rank
  FROM "PointEvent"
  GROUP BY account
`;

/** Count and read the clamped page in one snapshot, including when the board is empty. */
export async function readLeaderboardPage(ranks: Prisma.Sql, page: number, pageSize: number): Promise<LeaderboardPage> {
  const rows = await prisma.$queryRaw<{
    total: bigint; page: bigint; account: string | null; rank: bigint | null; points: bigint | null;
  }[]>`
    WITH ranked AS (${ranks}), bounds AS (
      SELECT COUNT(*) AS total,
        LEAST(${BigInt(page)}, GREATEST(1, (COUNT(*) + ${pageSize} - 1) / ${pageSize})) AS page
      FROM ranked
    )
    SELECT b.total, b.page, r.account, r.rank, r.points
    FROM bounds b LEFT JOIN ranked r
      ON r.rank > (b.page - 1) * ${pageSize} AND r.rank <= b.page * ${pageSize}
    ORDER BY r.rank
  `;
  const total = Number(rows[0]!.total);

  return {
    leaderboard: rows.flatMap((row) => row.account === null || row.rank === null ? [] : [
      { account: row.account, rank: Number(row.rank), points: Number(row.points) },
    ]),
    pagination: {
      page: Number(rows[0]!.page),
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export function readAllTimeLeaderboard(page: number, pageSize: number) {
  return readLeaderboardPage(allTimeRanks, page, pageSize);
}

export async function readMoiStanding(account: string): Promise<MoiStanding | null> {
  if (!isAddress(account, { strict: false })) return null;

  const normalized = account.toLowerCase();
  const [row] = await prisma.$queryRaw<{ rank: bigint; points: bigint }[]>`
    SELECT points, rank FROM (${allTimeRanks}) ranked WHERE account = ${normalized}
  `;
  return {
    account: normalized,
    rank: row && row.points > 0n ? Number(row.rank) : null,
    points: Number(row?.points ?? 0n),
  };
}
