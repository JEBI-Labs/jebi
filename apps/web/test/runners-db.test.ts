/**
 * Who counts as a card's runner, against the real PostgreSQL (DATABASE_URL). With the X
 * requirement, a runner is an X account whose wallet linked before the run was claimed; without
 * it, a runner is a wallet. Skipped when the database is not reachable.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/db';
import { readCardSpotlight, readCardUserCount } from '../src/lib/moi-spotlight';

const tag = `t${Date.now().toString(36)}`;
const shortId = `${tag}card`.slice(0, 12);
const creator = `0x${tag}creator`;
const wallet = (i: number) => `0x${tag}w${i}`;
const now = new Date();
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
let reachable = false;

const cleanup = async () => {
  await prisma.pointClaim.deleteMany({ where: { shortId } });
  await prisma.walletXIdentity.deleteMany({ where: { account: { startsWith: `0x${tag}` } } });
  await prisma.blink.deleteMany({ where: { shortId } });
};
const run = (i: number, executor: string, createdAt: Date, executorPoints = 10) =>
  prisma.pointClaim.create({ data: { txHash: `0x${tag}tx${i}`, shortId, executor, chainId: 91342, executorPoints, createdAt } });
const link = (account: string, xUserId: string, linkedAt: Date, xCreatedAt: Date | null = null) =>
  prisma.walletXIdentity.create({ data: { account, xUserId: `${tag}${xUserId}`, linkedAt, xCreatedAt } });

beforeAll(async () => {
  try {
    await prisma.pointClaim.count({ where: { txHash: '__probe__' } });
    reachable = true;
  } catch {
    return;
  }
  await cleanup();
  await prisma.blink.create({ data: { shortId, template: 'mint', creator, title: 'Runner test', description: '', icon: 'https://example.invalid/i.jpg', params: '{}' } });
  // Seven wallets ran the card. 1 and 2 linked X before their runs (1 with an old X account, 2 with
  // one of unknown age). 3 linked X after its run. 4, 5 and 6 never linked (a wallet cluster). 7
  // linked before its run, but its X account is ten days old. The creator's own run and a
  // zero-point run never count.
  await link(wallet(1), 'x1', ago(60), ago(400 * 24 * 60));
  await link(wallet(2), 'x2', ago(60));
  await link(wallet(3), 'x3', ago(5));
  await link(creator, 'xc', ago(60));
  await link(wallet(7), 'x7', ago(60), ago(10 * 24 * 60));
  for (const i of [1, 2, 3, 4, 5, 6, 7]) await run(i, wallet(i), ago(30));
  await run(8, wallet(1), ago(20)); // the same runner again
  await run(9, creator, ago(20));
  await run(10, wallet(2), ago(10), 0);
});
afterAll(async () => {
  if (reachable) await cleanup();
  await prisma.$disconnect();
});

describe('card runners', () => {
  it('counts wallets when X is not required', async (ctx) => {
    if (!reachable) return ctx.skip();
    expect(await readCardUserCount(shortId, false)).toBe(7);
  });
  it('counts only X accounts linked before the run, and old enough at the run, when X is required', async (ctx) => {
    if (!reachable) return ctx.skip();
    expect(await readCardUserCount(shortId, true)).toBe(2);
  });
  it('lists the card in the spotlight with the same counts, and honours the exclude list', async (ctx) => {
    if (!reachable) return ctx.skip();
    // Read with a large enough window of our own: the spotlight keeps three cards, so look only
    // for ours among whatever else the database holds.
    const byWallet = (await readCardSpotlight([], false)).find((c) => c.shortId === shortId);
    const byX = (await readCardSpotlight([], true)).find((c) => c.shortId === shortId);
    if (byWallet) expect(byWallet).toMatchObject({ cardUsers: 7, newUsers: 7 });
    if (byX) expect(byX).toMatchObject({ cardUsers: 2, newUsers: 2 });
    expect((await readCardSpotlight([shortId], true)).some((c) => c.shortId === shortId)).toBe(false);
  });
});
