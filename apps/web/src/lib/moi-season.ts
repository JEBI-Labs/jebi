import { Prisma, type MoiSeason } from "@prisma/client";
import { POINT_REASONS } from "@jebi/core";
import {
  GENESIS_MIN_CARD_USERS, GENESIS_MIN_RUN_DAYS, GENESIS_REWARD_LIMIT, GENESIS_SEASON_ID,
  type GenesisRewards,
} from "@/app/points/reward-types";
import { prisma } from "./db";
import { drawRosterHash, drawWinners, QUICKNET_HASH, readDrawBeacon, scheduledDrawRound } from "./genesis-draw";
import { HttpError } from "./http";
import { readMoiBadges } from "./moi-badges";
import { readLeaderboardPage } from "./moi-ranking";

type Progress = {
  account: string;
  points: bigint;
  rank: bigint | null;
  runDays: number;
  cardUsers: number;
  drawEligible: boolean;
};

async function loadSeason(db: Prisma.TransactionClient = prisma) {
  const season = await db.moiSeason.findUnique({ where: { id: GENESIS_SEASON_ID } });
  if (!season) throw new HttpError(404, "Genesis season has not started");
  return season;
}

/**
 * Score comes from credited card activity. Distinct run days use UTC and audience counts
 * use credited executions by other wallets. Eligibility is scoped to the season cutoff.
 */
function seasonProgress({ startsAt, closedAt }: MoiSeason) {
  const cutoff = closedAt ?? new Date();
  return Prisma.sql`
    WITH scores AS (
      SELECT account, SUM(points) AS points,
        COUNT(DISTINCT "createdAt"::date)::int AS "activeDays",
        COUNT(DISTINCT "createdAt"::date) FILTER (WHERE reason = ${POINT_REASONS.execute})::int AS "runDays",
        MAX("createdAt") AS "reachedAt"
      FROM "PointEvent"
      WHERE "createdAt" >= ${startsAt} AND "createdAt" < ${cutoff} AND points > 0
        AND reason IN (${POINT_REASONS.execute}, ${POINT_REASONS.creatorExecute}, ${POINT_REASONS.cardCreate})
      GROUP BY account
    ), audience AS (
      SELECT lower(card.creator) AS account, COUNT(DISTINCT c.executor)::int AS "cardUsers"
      FROM "PointClaim" c JOIN "Blink" card ON card."shortId" = c."shortId"
      WHERE c."createdAt" >= ${startsAt} AND c."createdAt" < ${cutoff}
        AND c."executorPoints" > 0 AND c.executor <> lower(card.creator)
      GROUP BY lower(card.creator)
    ), progress AS (
      SELECT account, COALESCE(s.points, 0) AS points, s."activeDays", s."reachedAt",
        COALESCE(s."runDays", 0) AS "runDays", COALESCE(a."cardUsers", 0) AS "cardUsers"
      FROM scores s FULL JOIN audience a USING (account)
    ), eligible AS (
      SELECT account, ROW_NUMBER() OVER (
        ORDER BY p.points DESC, p."activeDays" DESC, p."reachedAt" ASC, p.account ASC
      ) AS rank
      FROM progress p JOIN "WalletXIdentity" x USING (account)
      WHERE x."linkedAt" < ${cutoff} AND p.points > 0
        AND (p."runDays" >= ${GENESIS_MIN_RUN_DAYS} OR p."cardUsers" >= ${GENESIS_MIN_CARD_USERS})
    )
    SELECT p.account, p.points, p."runDays", p."cardUsers", r.rank,
      (x.account IS NOT NULL AND p.points > 0 AND (r.rank IS NULL OR r.rank > ${GENESIS_REWARD_LIMIT})) AS "drawEligible"
    FROM progress p LEFT JOIN eligible r USING (account)
    LEFT JOIN "WalletXIdentity" x ON x.account = p.account AND x."linkedAt" < ${cutoff}
  `;
}

function standings(db: Prisma.TransactionClient, season: MoiSeason, filter?: { limit: number; account?: string }) {
  const where = filter
    ? Prisma.sql`rank <= ${filter.limit} OR account = ${filter.account ?? ""}`
    : Prisma.sql`rank IS NOT NULL OR "drawEligible"`;
  return db.$queryRaw<Progress[]>`
    SELECT * FROM (${seasonProgress(season)}) progress
    WHERE ${where}
    ORDER BY rank ASC NULLS LAST
  `;
}

export async function readGenesisLeaderboard(page: number, pageSize: number) {
  const season = await loadSeason();
  const ranks = season.closedAt
    ? Prisma.sql`SELECT account, points, rank::bigint FROM "MoiSeasonResult" WHERE "seasonId" = ${season.id}`
    : Prisma.sql`SELECT account, points, rank FROM (${seasonProgress(season)}) progress WHERE rank IS NOT NULL`;
  return readLeaderboardPage(ranks, page, pageSize);
}

export async function readGenesisRewards(account?: string, limit = 20): Promise<GenesisRewards> {
  const season = await loadSeason();
  const cutoff = season.closedAt ?? new Date();
  const [progress, stored, x, badges, award, draw] = await Promise.all([
    season.closedAt && !account ? [] : standings(prisma, season, { limit: season.closedAt ? 0 : limit, account }),
    season.closedAt ? prisma.moiSeasonResult.findMany({
      where: { seasonId: season.id, OR: [{ rank: { lte: limit } }, { account: account ?? "" }] },
      orderBy: { rank: "asc" },
    }) : [],
    account ? prisma.walletXIdentity.findUnique({ where: { account, linkedAt: { lt: cutoff } }, select: { account: true } }) : null,
    account ? readMoiBadges([account]) : null,
    account ? prisma.moiSeasonAward.findUnique({ where: { seasonId_account: { seasonId: season.id, account } } }) : null,
    season.closedAt ? prisma.moiSeasonDraw.findUnique({
      where: { seasonId: season.id },
      select: { round: true, randomness: true, candidates: true },
    }) : null,
  ]);
  const personal = progress.find((row) => row.account === account);
  const result = stored.find((row) => row.account === account);

  return {
    season: {
      phase: season.finalizedAt ? "final" : season.closedAt ? "drawing" : "open",
      startsAt: season.startsAt.toISOString(),
      closedAt: season.closedAt?.toISOString() ?? null,
    },
    leaderboard: season.closedAt
      ? stored.filter((row) => row.rank <= limit).map(({ account, rank, points }) => ({ account, rank, points: Number(points) }))
      : progress.filter((row) => row.rank !== null && Number(row.rank) <= limit)
        .map(({ account, rank, points }) => ({ account, rank: Number(rank), points: Number(points) })),
    draw: draw ? { round: draw.round, candidateCount: draw.candidates.length, settled: !!draw.randomness } : null,
    me: account ? {
      rank: season.closedAt ? result?.rank ?? null : personal?.rank ? Number(personal.rank) : null,
      points: Number(result?.points ?? personal?.points ?? 0n),
      runDays: personal?.runDays ?? 0,
      cardUsers: personal?.cardUsers ?? 0,
      linkedX: !!x,
      drawEligible: season.closedAt ? draw?.candidates.includes(account) ?? false : personal?.drawEligible ?? false,
      badges: badges?.[account] ?? [],
      award: award && season.finalizedAt ? { kind: award.kind, position: award.position, awardedAt: award.awardedAt.toISOString() } : null,
    } : null,
  };
}

export async function readGenesisDraw() {
  const draw = await prisma.moiSeasonDraw.findUnique({ where: { seasonId: GENESIS_SEASON_ID } });
  if (!draw) return null;
  const awards = draw.randomness ? await prisma.moiSeasonAward.findMany({
    where: { seasonId: GENESIS_SEASON_ID, kind: "draw" },
    orderBy: { position: "asc" },
    select: { account: true, position: true },
  }) : [];
  const { candidates, committedAt, rosterHash, round, randomness, signature } = draw;
  return { chain: QUICKNET_HASH, round, committedAt, rosterHash, candidates, randomness, signature, winners: awards };
}

function lockSeason(db: Prisma.TransactionClient) {
  return db.$queryRaw`SELECT id FROM "MoiSeason" WHERE id = ${GENESIS_SEASON_ID} FOR UPDATE`;
}

async function databaseNow(db: Prisma.TransactionClient) {
  const [row] = await db.$queryRaw<{ at: Date }[]>`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at`;
  return row!.at;
}

async function issueAwards(db: Prisma.TransactionClient, seasonId: string, drawn: string[]) {
  const ranked = await db.moiSeasonResult.findMany({
    where: { seasonId, rank: { lte: GENESIS_REWARD_LIMIT } },
    select: { account: true, rank: true },
  });
  const awardedAt = await databaseNow(db);
  await db.moiSeasonAward.createMany({
    data: [
      ...ranked.map(({ account, rank }) => ({ seasonId, account, kind: "ranked" as const, position: rank, awardedAt })),
      ...drawn.map((account, index) => ({ seasonId, account, kind: "draw" as const, position: index + 1, awardedAt })),
    ],
  });
  return db.moiSeason.update({ where: { id: seasonId }, data: { finalizedAt: awardedAt } });
}

async function freezeGenesisSeason() {
  return prisma.$transaction(async (db) => {
    await lockSeason(db);
    const season = await loadSeason(db);
    if (season.finalizedAt) return;
    const existing = await db.moiSeasonDraw.findUnique({ where: { seasonId: season.id }, select: { round: true } });
    if (existing) return existing.round;

    const closedAt = season.closedAt ?? await databaseNow(db);
    const rows = await standings(db, { ...season, closedAt });
    const ranked = rows.filter((row) => row.rank !== null);
    const candidates = rows.filter((row) => row.drawEligible).map((row) => row.account).sort();
    for (let start = 0; start < ranked.length; start += 500) {
      await db.moiSeasonResult.createMany({
        data: ranked.slice(start, start + 500).map(({ account, points, rank }) => ({
          seasonId: season.id, account, points, rank: Number(rank), proof: [],
        })),
      });
    }

    await db.moiSeason.update({ where: { id: season.id }, data: { closedAt } });
    if (!candidates.length) {
      await issueAwards(db, season.id, []);
      return;
    }
    const committedAt = await databaseNow(db);
    const round = scheduledDrawRound(committedAt);
    await db.moiSeasonDraw.create({
      data: { seasonId: season.id, candidates, rosterHash: drawRosterHash(candidates), round, committedAt },
    });
    return round;
  }, { timeout: 30_000 });
}

export async function closeGenesisSeason() {
  const round = await freezeGenesisSeason();
  if (round !== undefined) {
    const beacon = await readDrawBeacon(round);
    if (beacon) {
      await prisma.$transaction(async (db) => {
        await lockSeason(db);
        const season = await loadSeason(db);
        if (season.finalizedAt) return;
        const draw = await db.moiSeasonDraw.findUniqueOrThrow({ where: { seasonId: season.id } });
        if (draw.round !== beacon.round) throw new HttpError(409, "Unexpected draw round");
        await issueAwards(db, season.id, drawWinners(draw.candidates, beacon.randomness));
        await db.moiSeasonDraw.update({
          where: { seasonId: season.id },
          data: { randomness: beacon.randomness, signature: beacon.signature },
        });
      }, { timeout: 30_000 });
    }
  }

  const season = await loadSeason();
  const counts = await prisma.moiSeasonAward.groupBy({
    by: ["kind"], where: { seasonId: season.id }, _count: { _all: true },
  });
  return {
    closedAt: season.closedAt,
    finalizedAt: season.finalizedAt,
    round: round ?? (await prisma.moiSeasonDraw.findUnique({ where: { seasonId: season.id }, select: { round: true } }))?.round ?? null,
    ranked: counts.find((row) => row.kind === "ranked")?._count._all ?? 0,
    drawn: counts.find((row) => row.kind === "draw")?._count._all ?? 0,
  };
}
