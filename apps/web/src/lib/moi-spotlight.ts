import { prisma } from "./db";

export type SpotlightCard = { shortId: string; title: string; newUsers: number; cardUsers: number };

/**
 * This week's three cards with the most new runners (the /explore spotlight). `exclude`: short ids
 * kept out of the list (JEBI_FEATURED_EXCLUDE, the same list that keeps a card off the home hero).
 * Display only: a card's Community Pick status (readCardUserCount) does not depend on it.
 */
export function readCardSpotlight(exclude: readonly string[] = []) {
  const skip = [...exclude];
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
    WHERE c."newUsers" > 0 AND NOT (c."shortId" = ANY(${skip}::text[]))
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
