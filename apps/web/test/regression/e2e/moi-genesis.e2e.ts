import { randomBytes } from "node:crypto";
import { CHAIN_ID, POINT_REASONS } from "@jebi/core";
import { concatHex, encodeAbiParameters, keccak256, type Address, type Hex } from "viem";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { GenesisRewards } from "../../../src/app/points/reward-types";

const dbUrl = new URL(process.env.DATABASE_URL ?? "postgresql://invalid/invalid");
if (!["127.0.0.1", "localhost", "[::1]"].includes(dbUrl.hostname) || !/^\/jebi_audit_\w+$/.test(dbUrl.pathname)) {
  throw new Error("Use a local throwaway PostgreSQL database named jebi_audit_*");
}

const token = "test-season-admin-token";
Object.assign(process.env, { JEBI_ADMIN_TOKEN: token, JEBI_RATE_LIMIT: "false" });
const chain = vi.hoisted(() => ({ readContract: vi.fn() }));
vi.mock("../../../src/lib/server-config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/lib/server-config")>();
  return { ...actual, giwaClient: { ...actual.giwaClient, readContract: chain.readContract } };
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

function action(name: string, authorized = true, address?: string) {
  return post(new Request(`${origin}${path}`, {
    method: "POST", body: JSON.stringify({ action: name, address }),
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
    expect((await data(maker)).season).toMatchObject({ phase: "open", closedAt: null, reviewUntil: null });
    expect((await action("close", false)).status).toBe(401);
    expect((await action("finalize")).status).toBe(409);

    await prisma.blink.create({ data: { shortId: cardId, creator: maker, icon: "https://jebi.app/img/hero.jpg", template: "mint", title: "Genesis fixture", description: "Test card", params: "{}" } });
    await prisma.pointClaim.createMany({ data: [receipt(early, at(1)), receipt(early, at(1.5)), receipt(late, at(2)), receipt(maker, at(1)), receipt(repeat, at(2), 0)] });
    await prisma.walletXIdentity.createMany({ data: [identity(maker, at(0)), identity(early, at(0)), identity(late, at(0)), identity(repeat, at(0)), identity(lateX, at(6))] });
    await prisma.pointEvent.createMany({ data: [
      run(early, at(1)), run(early, at(2)), run(late, at(1.25)), run(late, at(2.25)),
      run(repeat, at(1)), run(repeat, at(1.5)), run(early, at(-1), 100),
      run(lateX, at(1)), run(lateX, at(2)),
      { account: repeat, reason: POINT_REASONS.referralInviter, points: 1_000, createdAt: at(1) },
      { account: maker, reason: POINT_REASONS.cardCreate, points: 20, createdAt: at(1.5) },
      { account: maker, reason: POINT_REASONS.creatorExecute, points: 10, createdAt: at(2) },
    ] });

    const season = await data(maker);
    expect(season.leaderboard.map(({ account, points }) => [account, points]).slice(0, 4)).toEqual([[maker, 30], [early, 20], [lateX, 20], [late, 20]]);
    expect(season.me).toMatchObject({ rank: 1, cardUsers: 2, runDays: 0, linkedX: true, badges: ["cardMaker"], claim: null });
    expect((await data(repeat)).me).toMatchObject({ rank: null, points: 20, runDays: 1, badges: ["firstFlight"] });
  });

  it("counts only new credited card users in the weekly spotlight", async () => {
    const currentWeek = new Date(Math.floor(now.getTime() / day) * day - ((now.getUTCDay() + 6) % 7) * day);
    const thisWeek = new Date(Math.max(currentWeek.getTime(), Date.now() - 100));
    await prisma.pointClaim.createMany({ data: [receipt(early, thisWeek), receipt(wallet(6), thisWeek), receipt(wallet(7), thisWeek), receipt(wallet(8), thisWeek)] });
    const { readCardSpotlight, readCardUserCount } = await import("../../../src/lib/moi-spotlight");
    expect(await readCardUserCount(cardId)).toBe(5);
    expect((await readCardSpotlight()).find((card) => card.shortId === cardId)).toMatchObject({ cardUsers: 5, newUsers: 3 });
  });

  it("closes only by operator, freezes eligibility at cutoff, and issues proofs for at most 1,000 wallets", async () => {
    const closed = await Promise.all([action("close"), action("close")]);
    expect(closed.map((reply) => reply.status)).toEqual([200, 200]);
    const [a, b] = await Promise.all(closed.map((reply) => reply.json()));
    expect(a.closedAt).toEqual(b.closedAt);
    expect((await data(maker)).season.phase).toBe("review");
    expect((await action("finalize")).status).toBe(409);

    // Move only this disposable database's cutoff back to simulate the end of review.
    await prisma.moiSeason.update({ where: { id: "genesis" }, data: { closedAt: at(4) } });
    await prisma.pointEvent.create({ data: run(early, at(5), 500) });
    const extras = Array.from({ length: 998 }, (_, index) => wallet(100 + index));
    await prisma.walletXIdentity.createMany({ data: extras.map((account) => identity(account, at(0))) });
    await prisma.pointEvent.createMany({ data: extras.flatMap((account) => [run(account, at(1), 5), run(account, at(2), 5)]) });

    const finalized = await Promise.all([action("finalize"), action("finalize")]);
    expect(finalized.map((reply) => reply.status)).toEqual([200, 200]);
    const [first, second] = await Promise.all(finalized.map((reply) => reply.json()));
    expect(first).toEqual(second);
    expect(first).toMatchObject({ recipients: 1000, merkleRoot: expect.stringMatching(/^0x[0-9a-f]{64}$/) });
    expect((await data(early)).me).toMatchObject({ rank: 2, points: 20, badges: ["top10", "firstFlight"] });
    expect((await data(lateX)).me).toMatchObject({ rank: null, linkedX: false });
    expect((await data(extras.at(-1)!)).me).toMatchObject({ rank: 1001, claim: null });

    const contract = wallet(9999);
    chain.readContract.mockImplementation(async ({ functionName }: { functionName: string }) => ({
      merkleRoot: hash(), claimDeadline: BigInt(Math.floor(Date.now() / 1000) + 86400), supportsInterface: true,
    })[functionName]);
    expect((await action("publish", true, contract)).status).toBe(400);
    chain.readContract.mockImplementation(async ({ functionName }: { functionName: string }) => ({
      merkleRoot: first.merkleRoot, claimDeadline: BigInt(Math.floor(Date.now() / 1000) + 86400), supportsInterface: true,
    })[functionName]);
    expect((await action("publish", true, contract)).status).toBe(200);
    expect((await action("publish", true, wallet(9998))).status).toBe(409);

    const winner = (await data(maker)).me;
    expect(winner?.claim).toMatchObject({ contract, root: first.merkleRoot, windowClosed: false });
    const leaf = keccak256(keccak256(encodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }], [maker, 1n],
    )));
    const root = winner?.claim?.proof.reduce<Hex>((node, sibling) =>
      keccak256(concatHex(node < sibling ? [node, sibling] : [sibling, node])), leaf);
    expect(root).toBe(first.merkleRoot);
    expect((await data(extras.at(-1)!)).me?.claim).toBeNull();
  });
});
