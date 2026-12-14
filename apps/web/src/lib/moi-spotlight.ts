import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { pointsRequireX, X_MIN_ACCOUNT_AGE_DAYS } from "./x-identity";

export type SpotlightCard = { shortId: string; title: string; newUsers: number; cardUsers: number };

/**
 * Who counts as a card's runner. While points require a linked X account, a runner is an X
 * account, not a wallet: only runs claimed after the wallet linked X count, and wallets are
 * grouped by the X account behind them. A cluster of fresh wallets is then no runners at all, and
 * runs from before the requirement no longer hold a card in the spotlight or earn its badge.
 * Without the requirement (local, or X not configured) a runner is a wallet, as before.
 */
function runners(byX: boolean) {
  return byX
    ? { id: Prisma.sql`x."xUserId"`, join: Prisma.sql`JOIN "WalletXIdentity" x ON x.account = c.executor AND c."createdAt" >= GREATEST(x."linkedAt", COALESCE(x."xCreatedAt" + ${X_MIN_ACCOUNT_AGE_DAYS} * INTERVAL '1 day', x."linkedAt"))` }
    : { id: Prisma.sql`c.executor`, join: Prisma.empty };
}

/**
 * This week's three cards with the most new runners (the /explore spotlight). `exclude`: short ids
 * kept out of the list (JEBI_FEATURED_EXCLUDE, the same list that keeps a card off the home hero).
 * Display only: a card's Community Pick status (readCardUserCount) does not depend on it.
 */
export function readCardSpotlight(exclude: readonly string[] = [], byX = pointsRequireX()) {
  const skip = [...exclude];
  const r = runners(byX);
  return prisma.$queryRaw<SpotlightCard[]>`
    WITH first_runs AS (
      SELECT c."shortId", ${r.id} AS runner, MIN(c."createdAt") AS "firstRun"
      FROM "PointClaim" c
      JOIN "Blink" card ON card."shortId" = c."shortId"
      ${r.join}
      WHERE c."executorPoints" > 0 AND c.executor <> lower(card.creator)
      GROUP BY c."shortId", ${r.id}
    ), counts AS (
      SELECT "shortId", COUNT(*)::int AS "cardUsers",
        COUNT(*) FILTER (WHERE "firstRun" >= date_trunc('week', NOW() AT TIME ZONE 'UTC')
          AND "firstRun" < (NOW() AT TIME ZONE 'UTC'))::int AS "newUsers"
      FROM first_runs
      GROUP BY "shortId"
    )
    SELECT c."shortId", card.title, c."cardUsers", c."newUsers"
    FROM counts c JOIN "Blink" card ON card."shortId" = c."shortId"
    WHERE c."newUsers" > 0 AND card."deletedAt" IS NULL AND NOT (c."shortId" = ANY(${skip}::text[]))
    ORDER BY c."newUsers" DESC, c."cardUsers" DESC, c."shortId" ASC
    LIMIT 3
  `;
}

export async function readCardUserCount(shortId: string, byX = pointsRequireX()) {
  const r = runners(byX);
  const [row] = await prisma.$queryRaw<{ users: number }[]>`
    SELECT COUNT(DISTINCT ${r.id})::int AS users
    FROM "PointClaim" c JOIN "Blink" card ON card."shortId" = c."shortId"
    ${r.join}
    WHERE c."shortId" = ${shortId} AND c."executorPoints" > 0 AND c.executor <> lower(card.creator)
  `;
  return row?.users ?? 0;
}
