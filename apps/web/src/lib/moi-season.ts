import { Prisma, type MoiSeason } from "@prisma/client";
import { POINT_REASONS } from "@jebi/core";
import { type Address, type Hex } from "viem";
import {
  GENESIS_MIN_CARD_USERS, GENESIS_MIN_RUN_DAYS, GENESIS_REWARD_LIMIT, GENESIS_SEASON_ID,
  type GenesisRewards,
} from "@/app/points/reward-types";
import { prisma } from "./db";
import { genesisMerkleTree } from "./genesis-merkle";
import { HttpError } from "./http";
import { readMoiBadges } from "./moi-badges";
import { giwaClient } from "./server-config";
import { GENESIS_SBT_ABI, GENESIS_SBT_INTERFACE } from "@/app/points/genesis-sbt";

const REVIEW_HOURS = 48;
const HOUR = 60 * 60 * 1000;

type Progress = {
  account: string;
  points: bigint;
  rank: bigint | null;
  runDays: number;
  cardUsers: number;
};

function reviewUntil(closedAt: Date) {
  return new Date(closedAt.getTime() + REVIEW_HOURS * HOUR);
}

async function loadSeason(db: Prisma.TransactionClient = prisma) {
  const season = await db.moiSeason.findUnique({ where: { id: GENESIS_SEASON_ID } });
  if (!season) throw new HttpError(404, "Genesis season has not started");
  return season;
}

/**
 * Score comes from credited card activity. Distinct run days use UTC and audience counts
 * use credited executions by other wallets. Eligibility is scoped to the season cutoff.
 */
function standings(
  db: Prisma.TransactionClient,
  { startsAt, closedAt }: MoiSeason,
  filter?: { limit: number; account?: string },
) {
  const cutoff = closedAt ?? new Date();
  const selected = filter
    ? Prisma.sql`r.rank <= ${filter.limit} OR p.account = ${filter.account ?? ""}`
    : Prisma.sql`r.rank IS NOT NULL`;
  return db.$queryRaw<Progress[]>`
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
    SELECT p.account, p.points, p."runDays", p."cardUsers", r.rank
    FROM progress p LEFT JOIN eligible r USING (account)
    WHERE ${selected}
    ORDER BY r.rank ASC NULLS LAST
  `;
}

export async function readGenesisRewards(account?: string, limit = 20): Promise<GenesisRewards> {
  const season = await loadSeason();
  const cutoff = season.closedAt ?? new Date();
  const [progress, stored, x, badges] = await Promise.all([
    season.finalizedAt && !account ? [] : standings(prisma, season, { limit: season.finalizedAt ? 0 : limit, account }),
    season.finalizedAt ? prisma.moiSeasonResult.findMany({
      where: { seasonId: season.id, OR: [{ rank: { lte: limit } }, { account: account ?? "" }] },
      orderBy: { rank: "asc" },
    }) : [],
    account ? prisma.walletXIdentity.findUnique({ where: { account, linkedAt: { lt: cutoff } }, select: { account: true } }) : null,
    account ? readMoiBadges([account]) : null,
  ]);
  const personal = progress.find((row) => row.account === account);
  const result = stored.find((row) => row.account === account);
  const rank = season.finalizedAt ? result?.rank ?? null : personal?.rank ? Number(personal.rank) : null;

  return {
    season: {
      phase: season.finalizedAt ? "final" : season.closedAt ? "review" : "open",
      startsAt: season.startsAt.toISOString(),
      closedAt: season.closedAt?.toISOString() ?? null,
      reviewUntil: season.closedAt ? reviewUntil(season.closedAt).toISOString() : null,
      claimDeadline: season.claimDeadline?.toISOString() ?? null,
    },
    leaderboard: season.finalizedAt
      ? stored.filter((row) => row.rank <= limit).map(({ account, rank, points }) => ({ account, rank, points: Number(points) }))
      : progress.filter((row) => row.rank !== null && Number(row.rank) <= limit)
        .map(({ account, rank, points }) => ({ account, rank: Number(rank), points: Number(points) })),
    me: account ? {
      rank,
      points: Number(result?.points ?? personal?.points ?? 0n),
      runDays: personal?.runDays ?? 0,
      cardUsers: personal?.cardUsers ?? 0,
      linkedX: !!x,
      badges: badges?.[account] ?? [],
      claim: result && result.rank <= GENESIS_REWARD_LIMIT && season.claimContract && season.merkleRoot
        ? {
            contract: season.claimContract as Address, root: season.merkleRoot as Hex, proof: result.proof as Hex[],
            windowClosed: !!season.claimDeadline && season.claimDeadline.getTime() <= Date.now(),
          }
        : null,
    } : null,
  };
}

function lockSeason(db: Prisma.TransactionClient) {
  return db.$queryRaw`SELECT id FROM "MoiSeason" WHERE id = ${GENESIS_SEASON_ID} FOR UPDATE`;
}

async function databaseNow(db: Prisma.TransactionClient) {
  const [row] = await db.$queryRaw<{ at: Date }[]>`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at`;
  return row!.at;
}

export async function closeGenesisSeason() {
  return prisma.$transaction(async (db) => {
    await lockSeason(db);
    const season = await loadSeason(db);
    if (season.closedAt) return season;
    return db.moiSeason.update({ where: { id: season.id }, data: { closedAt: await databaseNow(db) } });
  });
}

async function finalSummary(db: Prisma.TransactionClient, season: MoiSeason) {
  const recipients = await db.moiSeasonResult.count({ where: { seasonId: season.id, rank: { lte: GENESIS_REWARD_LIMIT } } });
  return { finalizedAt: season.finalizedAt, merkleRoot: season.merkleRoot, recipients };
}

export async function finalizeGenesisSeason() {
  return prisma.$transaction(async (db) => {
    await lockSeason(db);
    const season = await loadSeason(db);
    if (season.finalizedAt) return finalSummary(db, season);
    const now = await databaseNow(db);
    if (!season.closedAt || now < reviewUntil(season.closedAt)) {
      throw new HttpError(409, "Season must close and complete its 48-hour review before finalization");
    }

    const ranked = await standings(db, season);
    const winners = ranked.slice(0, GENESIS_REWARD_LIMIT).map(({ account, rank }) => ({ account, rank: Number(rank) }));
    const { root, proofs } = genesisMerkleTree(winners);

    for (let start = 0; start < ranked.length; start += 500) {
      await db.moiSeasonResult.createMany({
        data: ranked.slice(start, start + 500).map(({ account, points, rank }, offset) => ({
          seasonId: season.id, account, points, rank: Number(rank), proof: proofs[start + offset] ?? [],
        })),
      });
    }
    const finalized = await db.moiSeason.update({
      where: { id: season.id }, data: { finalizedAt: now, merkleRoot: root },
    });
    return finalSummary(db, finalized);
  }, { timeout: 30_000 });
}

export async function publishGenesisSbt(address: Address) {
  const season = await loadSeason();
  if (!season.merkleRoot) throw new HttpError(409, "Finalized Genesis recipients are required");
  if (season.claimContract === address) return season;
  if (season.claimContract) throw new HttpError(409, "The Genesis SBT contract is already published");

  const [root, deadline, soulbound] = await Promise.all([
    giwaClient.readContract({ address, abi: GENESIS_SBT_ABI, functionName: "merkleRoot" }),
    giwaClient.readContract({ address, abi: GENESIS_SBT_ABI, functionName: "claimDeadline" }),
    giwaClient.readContract({ address, abi: GENESIS_SBT_ABI, functionName: "supportsInterface", args: [GENESIS_SBT_INTERFACE] }),
  ]);
  if (root.toLowerCase() !== season.merkleRoot || !soulbound || deadline <= BigInt(Math.floor(Date.now() / 1000))
    || deadline > BigInt(Math.floor(Date.now() / 1000) + 30 * 24 * 3600 + 120)) {
    throw new HttpError(400, "Contract must expose the finalized root and an active Genesis claim window on GIWA Sepolia");
  }
  return prisma.$transaction(async (db) => {
    await lockSeason(db);
    const current = await loadSeason(db);
    if (current.claimContract === address) return current;
    if (current.claimContract) throw new HttpError(409, "The Genesis SBT contract is already published");
    return db.moiSeason.update({
      where: { id: current.id }, data: { claimContract: address, claimDeadline: new Date(Number(deadline) * 1000) },
    });
  });
}
