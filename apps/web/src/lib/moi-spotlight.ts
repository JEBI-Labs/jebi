import { prisma } from "./db";

export type SpotlightCard = { shortId: string; title: string; newUsers: number; cardUsers: number };

export function readCardSpotlight() {
  return prisma.$queryRaw<SpotlightCard[]>`
    WITH first_runs AS (
      SELECT c."shortId", c.executor, MIN(c."createdAt") AS "firstRun"
      FROM "PointClaim" c
      JOIN "Blink" card ON card."shortId" = c."shortId"
      WHERE c."executorPoints" > 0 AND c.executor <> lower(card.creator)
      GROUP BY c."shortId", c.executor
    ), counts AS (
      SELECT "shortId", COUNT(*)::int AS "cardUsers",
        COUNT(*) FILTER (WHERE "firstRun" >= date_trunc('week', NOW() AT TIME ZONE 'UTC')
          AND "firstRun" < (NOW() AT TIME ZONE 'UTC'))::int AS "newUsers"
      FROM first_runs
      GROUP BY "shortId"
    )
    SELECT c."shortId", card.title, c."cardUsers", c."newUsers"
    FROM counts c JOIN "Blink" card ON card."shortId" = c."shortId"
    WHERE c."newUsers" > 0
    ORDER BY c."newUsers" DESC, c."cardUsers" DESC, c."shortId" ASC
    LIMIT 3
  `;
}

export async function readCardUserCount(shortId: string) {
  const [row] = await prisma.$queryRaw<{ users: number }[]>`
    SELECT COUNT(DISTINCT c.executor)::int AS users
    FROM "PointClaim" c JOIN "Blink" card ON card."shortId" = c."shortId"
    WHERE c."shortId" = ${shortId} AND c."executorPoints" > 0 AND c.executor <> lower(card.creator)
  `;
  return row?.users ?? 0;
}
