import { createHash, randomBytes } from "node:crypto";
import { CHAIN_ID, POINT_REASONS } from "@jebi/core";
import { NextRequest } from "next/server";
import type { Address } from "viem";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { GenesisRewards } from "../../../src/app/points/reward-types";

const dbUrl = new URL(process.env.DATABASE_URL ?? "postgresql://invalid/invalid");
if (!["127.0.0.1", "localhost", "[::1]"].includes(dbUrl.hostname) || !/^\/jebi_audit_\w+$/.test(dbUrl.pathname)) {
  throw new Error("Use a local throwaway PostgreSQL database named jebi_audit_*");
}

const token = "test-season-admin-token";
Object.assign(process.env, { JEBI_ADMIN_TOKEN: token, JEBI_RATE_LIMIT: "false" });
const beacon = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/genesis-draw", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/lib/genesis-draw")>();
  return { ...actual, readDrawBeacon: beacon };
});

const day = 86_400_000;
const now = new Date();
const start = new Date(Math.floor(now.getTime() / day) * day - 10 * day);
const at = (days: number) => new Date(start.getTime() + days * day);
const origin = "http://localhost:3330";
const path = "/api/points/rewards";
const hash = () => `0x${randomBytes(32).toString("hex")}`;
const prefix = randomBytes(16).toString("hex");
const wallet = (n: number) => `0x${prefix}${n.toString(16).padStart(8, "0")}` as Address;
const [maker, early, late, repeat, lateX] = [1, 2, 3, 4, 5].map(wallet);
const cardId = randomBytes(6).toString("hex");
let prisma: typeof import("../../../src/lib/db").prisma;
let get: typeof import("../../../src/app/api/points/rewards/route").GET;
let post: typeof import("../../../src/app/api/points/rewards/route").POST;
let original: Awaited<ReturnType<typeof prisma.moiSeason.findUniqueOrThrow>>;

beforeAll(async () => {
  ({ prisma } = await import("../../../src/lib/db"));
  ({ GET: get, POST: post } = await import("../../../src/app/api/points/rewards/route"));
  original = await prisma.moiSeason.findUniqueOrThrow({ where: { id: "genesis" } });
  await prisma.moiSeason.update({ where: { id: "genesis" }, data: { startsAt: start } });
});

afterAll(async () => {
  if (!prisma || !original) return;
  const testWallets = { startsWith: `0x${prefix}` };
  await prisma.$transaction([
    prisma.moiSeasonAward.deleteMany({ where: { seasonId: "genesis" } }),
    prisma.moiSeasonDraw.deleteMany({ where: { seasonId: "genesis" } }),
    prisma.moiSeasonResult.deleteMany({ where: { seasonId: "genesis" } }),
    prisma.moiSeason.update({ where: { id: original.id }, data: original }),
    prisma.walletXIdentity.deleteMany({ where: { account: testWallets } }),
    prisma.pointClaim.deleteMany({ where: { executor: testWallets } }),
    prisma.pointEvent.deleteMany({ where: { account: testWallets } }),
    prisma.blink.deleteMany({ where: { shortId: cardId } }),
  ]);
  await prisma.$disconnect();
});

async function data(account: string): Promise<GenesisRewards> {
  const reply = await get(new Request(`${origin}${path}?account=${account}`));
  expect(reply.status).toBe(200);
  return reply.json();
}

async function leaderboard(page: number, limit: number) {
  const { GET } = await import("../../../src/app/api/points/leaderboard/route");
  const reply = await GET(new NextRequest(`${origin}/api/points/leaderboard?scope=genesis&page=${page}&limit=${limit}`));
  expect(reply.status).toBe(200);
  return reply.json();
}

function action(name: string, authorized = true) {
  return post(new Request(`${origin}${path}`, {
    method: "POST", body: JSON.stringify({ action: name }),
    headers: authorized ? { authorization: `Bearer ${token}` } : {},
  }));
}

const run = (account: string, createdAt: Date, points = 10) =>
  ({ account, reason: POINT_REASONS.execute, points, createdAt, txHash: hash() });
const identity = (account: string, linkedAt: Date) => ({ account, xUserId: `fixture-${account}`, linkedAt });
const receipt = (executor: string, createdAt: Date, executorPoints = 10) =>
  ({ executor, createdAt, executorPoints, chainId: CHAIN_ID, shortId: cardId, txHash: hash() });

describe("Genesis rewards with PostgreSQL", () => {
  it("opens indefinitely and ranks distinct activity with an X identity and deterministic ties", async () => {
    expect(original.closedAt).toBeNull();
    expect((await data(maker)).season).toMatchObject({ phase: "open", closedAt: null });
    expect((await action("close", false)).status).toBe(401);
    expect((await action("finalize")).status).toBe(400);

    await prisma.blink.create({ data: { shortId: cardId, creator: maker, icon: "https://jebi.app/img/hero.jpg", template: "mint", title: "Genesis fixture", description: "Test card", params: "{}" } });
    await prisma.pointClaim.createMany({ data: [receipt(early, at(1)), receipt(early, at(1.5)), receipt(late, at(2)), receipt(maker, at(1)), receipt(repeat, at(2), 0)] });
    await prisma.walletXIdentity.createMany({ data: [identity(maker, at(0)), identity(early, at(0)), identity(late, at(0)), identity(repeat, at(0)), identity(lateX, at(30))] });
    await prisma.pointEvent.createMany({ data: [
      run(early, at(1)), run(early, at(2)), run(late, at(1.25)), run(late, at(2.25)),
      run(repeat, at(1)), run(repeat, at(1.5)), run(early, at(-1), 100),
      run(lateX, at(1)), run(lateX, at(2)),
      { account: repeat, reason: POINT_REASONS.referralInviter, points: 1_000, createdAt: at(1) },
      { account: maker, reason: POINT_REASONS.cardCreate, points: 20, createdAt: at(1.5) },
      { account: maker, reason: POINT_REASONS.creatorExecute, points: 10, createdAt: at(2) },
    ] });

    const season = await data(maker);
    expect(season.leaderboard.map(({ account, points }) => [account, points]).slice(0, 3)).toEqual([[maker, 30], [early, 20], [late, 20]]);
    expect(season.me).toMatchObject({ rank: 1, cardUsers: 2, runDays: 0, linkedX: true, badges: ["cardMaker"], drawEligible: false, award: null });
    expect((await data(repeat)).me).toMatchObject({ rank: null, points: 20, runDays: 1, badges: ["firstFlight"], drawEligible: true });
    expect(await leaderboard(2, 2)).toMatchObject({
      leaderboard: [{ account: late, rank: 3, points: 20 }],
      pagination: { page: 2, pageSize: 2, total: 3, totalPages: 2 },
    });
  });

  it("counts only new credited card users in the weekly spotlight", async () => {
    const currentWeek = new Date(Math.floor(now.getTime() / day) * day - ((now.getUTCDay() + 6) % 7) * day);
    const thisWeek = new Date(Math.max(currentWeek.getTime(), Date.now() - 100));
    await prisma.pointClaim.createMany({ data: [receipt(early, thisWeek), receipt(wallet(6), thisWeek), receipt(wallet(7), thisWeek), receipt(wallet(8), thisWeek)] });
    const { readCardSpotlight, readCardUserCount } = await import("../../../src/lib/moi-spotlight");
    expect(await readCardUserCount(cardId)).toBe(5);
    expect((await readCardSpotlight()).find((card) => card.shortId === cardId)).toMatchObject({ cardUsers: 5, newUsers: 3 });
  });

  it("freezes the roster, excludes the top 1,000 and awards 100 distinct wallets during operator close", async () => {
    const extras = Array.from({ length: 998 }, (_, index) => wallet(100 + index));
    const newcomers = Array.from({ length: 104 }, (_, index) => wallet(2000 + index));
    await prisma.walletXIdentity.createMany({ data: [...extras, ...newcomers].map((account) => identity(account, at(0))) });
    await prisma.pointEvent.createMany({ data: [
      ...extras.flatMap((account) => [run(account, at(1), 5), run(account, at(2), 5)]),
      ...newcomers.map((account) => run(account, at(9), 10)),
    ] });

    expect((await data(newcomers[0]!)).me).toMatchObject({ runDays: 1, drawEligible: true, rank: null, award: null });
    beacon.mockResolvedValue(null);
    const close = await action("close");
    expect(close.status).toBe(202);
    const pending = await close.json();
    expect(pending).toMatchObject({ finalizedAt: null, round: expect.any(Number), ranked: 0, drawn: 0 });
    expect((await data(maker)).season.phase).toBe("drawing");
    expect((await data(maker)).me?.badges).toEqual(["cardMaker"]);
    const lastPage = await leaderboard(167, 6);
    expect(lastPage.pagination).toEqual({ page: 167, pageSize: 6, total: 1001, totalPages: 167 });
    expect(lastPage.leaderboard.map(({ rank }: { rank: number }) => rank)).toEqual([997, 998, 999, 1000, 1001]);

    const frozen = await prisma.moiSeasonDraw.findUniqueOrThrow({ where: { seasonId: "genesis" } });
    expect(frozen.candidates).toHaveLength(106);
    expect(new Set(frozen.candidates).size).toBe(106);
    expect(frozen.candidates).toContain(extras.at(-1));
    expect(frozen.candidates).not.toContain(maker);
    expect(frozen.candidates).not.toContain(lateX);
    expect(frozen.rosterHash).toBe(createHash("sha256").update(frozen.candidates.join("\n")).digest("hex"));

    // Activity credited after the cutoff can still count toward lifetime MOI.
    await prisma.pointEvent.create({ data: run(early, new Date(Date.parse(pending.closedAt) + 1000), 500) });
    const randomness = "01".repeat(32);
    const signature = "02".repeat(48);
    beacon.mockImplementation(async (round: number) => ({ round, randomness, signature }));
    const settled = await Promise.all([action("close"), action("close")]);
    expect(settled.map((reply) => reply.status)).toEqual([200, 200]);
    const [first, second] = await Promise.all(settled.map((reply) => reply.json()));
    expect(first).toEqual(second);
    expect(first).toMatchObject({ closedAt: pending.closedAt, round: pending.round, ranked: 1000, drawn: 100 });
    expect(await leaderboard(167, 6)).toEqual(lastPage);
    expect((await action("close")).status).toBe(200);
    expect((await data(early)).me).toMatchObject({
      rank: 2, points: 20, badges: ["rankedSbt", "top10", "firstFlight"], award: { kind: "ranked", position: 2 },
    });
    expect((await data(lateX)).me).toMatchObject({ rank: null, linkedX: false, award: null });

    const { GET: audit } = await import("../../../src/app/api/points/rewards/draw/route");
    const proof = (await (await audit(new Request(`${origin}${path}/draw`))).json()).draw;
    expect(proof).toMatchObject({ candidates: frozen.candidates, rosterHash: frozen.rosterHash, round: frozen.round, randomness, signature });
    const awardRows = await prisma.moiSeasonAward.findMany({ where: { seasonId: "genesis" } });
    expect(awardRows).toHaveLength(1100);
    expect(new Set(awardRows.map((row) => row.account)).size).toBe(1100);
    const independentlyRanked = frozen.candidates
      .map((account) => [createHash("sha256").update(`${randomness}:${account}`).digest("hex"), account])
      .sort().slice(0, 100).map(([, account], index) => ({ account, position: index + 1 }));
    expect(proof.winners).toEqual(independentlyRanked);
    expect((await data(proof.winners[0].account)).me).toMatchObject({
      badges: ["drawSbt", "firstFlight"], award: { kind: "draw", position: 1 },
    });
  });
});
