import { createHash, randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { CHAIN_ID, MOI_PROGRAM, POINT_REASONS } from '@jebi/core';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { missionPeriods, referralGoals, referralMessage, type MoiProgramState, type ReferralAction } from '../../../src/lib/moi-program';
import type { ClaimInput } from '../../../src/lib/points-ledger';
import type { ReceiptClient } from '../../../src/lib/points';

const dbUrl = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid/invalid');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(dbUrl.hostname) || !/^\/jebi_audit_\w+$/.test(dbUrl.pathname)) {
  throw new Error('Use a local throwaway PostgreSQL database named jebi_audit_*');
}

const origin = 'http://localhost:3330';
Object.assign(process.env, { NEXT_PUBLIC_BASE_URL: origin, JEBI_RATE_LIMIT: 'false', JEBI_REQUIRE_X_LINK: 'false' });

type Wallet = ReturnType<typeof privateKeyToAccount>;
type RequestHandler = (req: NextRequest) => Promise<Response>;
const wallet = () => privateKeyToAccount(generatePrivateKey());
const receiptHash = () => `0x${randomBytes(32).toString('hex')}` as const;

let prisma: typeof import('../../../src/lib/db').prisma;
let claim: RequestHandler;
let postReferral: RequestHandler;
let getReferral: RequestHandler;
let getPoints: RequestHandler;
let getLeaderboard: RequestHandler;
let recordClaim: typeof import('../../../src/lib/points-ledger').recordClaim;
let postX: RequestHandler;
let finishX: RequestHandler;
let receiptClient: ReceiptClient | undefined;

vi.mock('../../../src/lib/server-config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/lib/server-config')>();
  return {
    ...actual,
    clientFor: (id: number) => id === CHAIN_ID ? receiptClient : undefined,
    giwaClient: { ...actual.giwaClient, verifyMessage: vi.fn().mockResolvedValue(false) },
  };
});

beforeAll(async () => {
  prisma = (await import('../../../src/lib/db')).prisma;
  const route = await import('../../../src/app/api/points/referrals/route');
  postReferral = route.POST;
  getReferral = route.GET;
  claim = (await import('../../../src/app/api/points/claim/route')).POST;
  getPoints = (await import('../../../src/app/api/points/route')).GET;
  getLeaderboard = (await import('../../../src/app/api/points/leaderboard/route')).GET;
  recordClaim = (await import('../../../src/lib/points-ledger')).recordClaim;
  postX = (await import('../../../src/app/api/identity/x/route')).POST;
  finishX = (await import('../../../src/app/api/identity/x/callback/route')).GET;
});

afterAll(async () => { await prisma?.$disconnect(); });

function request(path: string, body?: object, headers: Record<string, string> = {}) {
  return new NextRequest(`${origin}${path}`, {
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    headers: { 'content-type': 'application/json', ...headers },
  });
}

async function signAction(account: Wallet, action: ReferralAction, code = '', options: { site?: string; issuedAt?: number } = {}) {
  const issuedAt = options.issuedAt ?? Math.floor(Date.now() / 1000);
  const signature = await account.signMessage({ message: referralMessage(options.site ?? origin, account.address, action, code, issuedAt) });
  return { account: account.address, action, code, issuedAt, signature };
}

async function act(account: Wallet, action: ReferralAction, code = '') {
  return postReferral(request('/api/points/referrals', await signAction(account, action, code)));
}

async function createCode(account: Wallet) {
  const result = await act(account, 'create-code');
  expect(result.status).toBe(200);
  return (await result.json() as { code: string }).code;
}

async function program(account: Wallet): Promise<MoiProgramState> {
  const result = await getReferral(request(`/api/points/referrals?account=${account.address}`));
  expect(result.status).toBe(200);
  return result.json();
}

const limits = { perAccountDaily: 20, perAccountPerCardDaily: 20, freePerAccountDaily: 20, perCardDaily: 20, perCreatorDaily: 20, cardCreatePerCreatorDaily: 20 };

function execution(executor: Wallet, creator: Wallet, over: Partial<ClaimInput> = {}): ClaimInput {
  return {
    txHash: receiptHash(), shortId: randomBytes(6).toString('hex'), creator: creator.address, executor: executor.address,
    chainId: CHAIN_ID, stage: 0, units: 1, free: false, minedAt: new Date(Date.now() + 1_000), legacyCard: true, ...over,
  };
}

describe('MOI referrals with PostgreSQL', () => {
  it('resets the daily and weekly missions at UTC boundaries', () => {
    const periods = missionPeriods(new Date('2026-11-29T23:59:59.999Z'));
    expect(periods.day.toISOString()).toBe('2026-11-29T00:00:00.000Z');
    expect(periods.week.toISOString()).toBe('2026-11-23T00:00:00.000Z');
    expect(periods.nextDay.toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(periods.nextWeek).toEqual(periods.nextDay);
    expect(missionPeriods(periods.nextWeek).nextWeek.toISOString()).toBe('2026-12-07T00:00:00.000Z');
  });

  it('offers a next referral goal after five and after the named milestones', () => {
    expect(referralGoals(0)).toEqual([1, 3, 5, 10]);
    expect(referralGoals(5)).toEqual([5, 10, 25, 50]);
    expect(referralGoals(99)).toEqual([50, 100, 150, 200]);
    expect(referralGoals(127)).toEqual([100, 150, 200, 250]);
  });

  it('binds signatures to the site, wallet, and action, and accepts one permanent inviter', async () => {
    const [inviter, another, invitee, existing] = Array.from({ length: 4 }, wallet);
    const code = await createCode(inviter);
    expect(await createCode(inviter)).toBe(code);
    const alternative = await createCode(another);
    expect((await act(inviter, 'accept-code', code)).status).toBe(400);

    const signed = await signAction(invitee, 'accept-code', code);
    const wrongSite = await signAction(invitee, 'accept-code', code, { site: 'https://another.example' });
    const expired = await signAction(invitee, 'accept-code', code, { issuedAt: Math.floor(Date.now() / 1000) - 301 });
    for (const body of [{ ...signed, code: alternative }, { ...signed, account: existing.address }, { ...signed, action: 'create-code' }, wrongSite]) {
      expect((await postReferral(request('/api/points/referrals', body))).status).toBe(401);
    }
    expect((await postReferral(request('/api/points/referrals', expired))).status).toBe(400);
    expect((await act(invitee, 'accept-code', code)).status).toBe(200);
    expect((await act(invitee, 'accept-code', code)).status).toBe(200);
    expect((await act(invitee, 'accept-code', alternative)).status).toBe(409);
    expect(await program(invitee)).toMatchObject({ referral: { status: 'pending' } });
    expect(await program(inviter)).toMatchObject({ referral: { pending: 1, qualified: 0, earned: 0 } });

    await recordClaim(prisma, execution(existing, inviter), limits);
    expect((await act(existing, 'accept-code', code)).status).toBe(409);
    expect(await program(existing)).toMatchObject({ referral: { status: 'ineligible' } });
  });

  it('verifies a receipt through the normal claim route and credits the history and leaderboard once', async () => {
    const inviter = wallet();
    const invitee = wallet();
    const creator = wallet();
    const shortId = randomBytes(6).toString('hex');
    const txHash = receiptHash();
    const code = await createCode(inviter);
    expect((await act(invitee, 'accept-code', code)).status).toBe(200);
    await prisma.blink.create({ data: {
      shortId, template: 'transfer', creator: creator.address.toLowerCase(), title: 'Test transfer', description: 'Test transfer',
      icon: `${origin}/card-icon.png`, params: JSON.stringify({ recipient: creator.address }), legacy: true,
      createdAt: new Date(Date.now() - 60_000),
    } });
    const receipt = { status: 'success', from: invitee.address, to: creator.address, blockHash: `0x${'b1'.repeat(32)}` } as const;
    const timestamp = BigInt(Math.ceil(Date.now() / 1000) + 1);
    receiptClient = {
      getTransactionReceipt: async () => receipt,
      getBlock: async () => ({ timestamp }),
      getTransaction: async () => ({ ...receipt, input: '0x', value: 100n }),
    };
    async function claimTx() {
      const response = await claim(request('/api/points/claim', { shortId, txHash }));
      const body = await response.json();
      expect(response.status, JSON.stringify(body)).toBe(200);
      return body;
    }
    expect(await claimTx()).toMatchObject({ alreadyClaimed: false, credited: expect.arrayContaining([
      { account: inviter.address.toLowerCase(), points: 20, reason: POINT_REASONS.referralInviter },
      { account: invitee.address.toLowerCase(), points: 10, reason: POINT_REASONS.referralInvitee },
    ]) });
    expect(await claimTx()).toMatchObject({ alreadyClaimed: true });
    expect(await program(invitee)).toMatchObject({
      daily: { runs: 1 }, weekly: { runs: 1 }, milestones: { firstRun: true, firstCreatorRun: false }, referral: { status: 'qualified' },
    });
    expect((await program(creator)).milestones).toEqual({ firstRun: false, firstCreatorRun: true });
    const points = await (await getPoints(request(`/api/points?account=${invitee.address}`))).json();
    expect(points.total).toBe(20);
    expect(await prisma.pointEvent.count({ where: { txHash, reason: { in: [POINT_REASONS.referralInviter, POINT_REASONS.referralInvitee] } } })).toBe(2);
    const leaderboard = await (await getLeaderboard(request('/api/points/leaderboard?limit=100'))).json();
    expect(JSON.stringify(leaderboard)).toContain(inviter.address.toLowerCase());
  });

  it('ignores ineligible receipts, limits wallet-only rewards, and keeps paying X-verified referrals under concurrency', async () => {
    const inviter = wallet();
    const creator = wallet();
    const invitees = Array.from({ length: 6 }, wallet);
    const target = invitees[0];
    const code = await createCode(inviter);
    await Promise.all(invitees.map(async (invitee) => expect((await act(invitee, 'accept-code', code)).status).toBe(200)));
    const oldest = new Date(Date.now() - 60_000);
    await recordClaim(prisma, execution(target, creator, { minedAt: oldest }), limits);
    await recordClaim(prisma, execution(target, creator, { free: true }), limits);
    await recordClaim(prisma, execution(target, target), limits);
    await recordClaim(prisma, execution(target, creator, { chainId: 11155111 }), limits);
    await recordClaim(prisma, execution(target, creator), { ...limits, perAccountDaily: 0 });
    expect((await program(target)).referral.status).toBe('pending');

    const claims = invitees.map((invitee) => execution(invitee, creator));
    const simultaneous = [...claims, execution(target, creator), claims[0]];
    await Promise.all(simultaneous.map((entry) => recordClaim(prisma, entry, limits)));
    const { referral } = await program(inviter);
    expect(referral).toMatchObject({ pending: 0, qualified: 6, rewarded: MOI_PROGRAM.walletOnlyReferralLimit, earned: 100 });
    const inviteePoints = await prisma.pointEvent.groupBy({
      by: ['account'], where: { account: { in: invitees.map((address) => address.address.toLowerCase()) }, reason: POINT_REASONS.referralInvitee },
      _count: { _all: true }, _sum: { points: true },
    });
    expect(inviteePoints).toHaveLength(6);
    for (const entry of inviteePoints) expect(entry).toMatchObject({ _count: { _all: 1 }, _sum: { points: MOI_PROGRAM.inviteeBonus } });

    const moreInvitees = [wallet(), wallet()];
    await prisma.walletXIdentity.createMany({ data: [inviter, ...moreInvitees].map((owner) => ({
      account: owner.address.toLowerCase(), xUserId: (BigInt(`0x${randomBytes(8).toString('hex')}`) + 1n).toString(),
    })) });
    await Promise.all(moreInvitees.map(async (owner) => expect((await act(owner, 'accept-code', code)).status).toBe(200)));
    await Promise.all(moreInvitees.map((owner) => recordClaim(prisma, execution(owner, creator), limits)));
    expect((await program(inviter)).referral).toMatchObject({ pending: 0, qualified: 8, rewarded: 7, earned: 140 });
  });
});

describe('wallet and X identity', () => {
  it('keeps referrals available when the X OAuth client is unconfigured', async () => {
    vi.stubEnv('JEBI_X_CLIENT_ID', 'configured-client');
    vi.stubEnv('JEBI_X_CLIENT_SECRET', undefined);
    vi.stubEnv('JEBI_REQUIRE_X_LINK', 'true');
    const provider = vi.spyOn(globalThis, 'fetch');
    try {
      const owner = wallet();
      const response = await postX(request('/api/identity/x', { action: 'begin', account: owner.address }, { origin }));
      expect(response.status).toBe(503);
      expect(await createCode(owner)).toMatch(/^[a-f0-9]{16}$/);
      expect(provider).not.toHaveBeenCalled();
    } finally {
      provider.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('binds wallet approval and X PKCE to one browser, consumes the callback once, and prevents reuse of the X ID', async () => {
    const [account, second] = [wallet(), wallet()];
    const invite = '0123456789abcdef';
    const endpoint = '/api/identity/x';
    const begin = (owner: Wallet, headers: Record<string, string>) => postX(request(endpoint, { action: 'begin', account: owner.address, invite }, headers));
    vi.stubEnv('JEBI_X_CLIENT_ID', 'test-client');
    vi.stubEnv('JEBI_X_CLIENT_SECRET', 'test-secret');
    let challenge: string | null = null;
    const profileId = BigInt(`0x${randomBytes(8).toString('hex')}`).toString();
    const provider = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url === 'https://api.x.com/2/oauth2/token') {
        const form = init?.body as URLSearchParams;
        expect(form.get('redirect_uri')).toBe(`${origin}${endpoint}/callback`);
        expect(form.get('code')).toBe('provider-code');
        expect(createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')).toBe(challenge);
        expect(init?.headers).toMatchObject({ Authorization: `Basic ${Buffer.from('test-client:test-secret').toString('base64')}` });
        return Response.json({ access_token: 'test-access-token' });
      }
      expect(url).toBe('https://api.x.com/2/users/me');
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer test-access-token' });
      return Response.json({ data: { id: profileId, username: 'safe-mock' } });
    });
    try {
      expect((await begin(account, { origin: 'https://other.example' })).status).toBe(403);

      for (const [owner, expected] of [[account, 'linked'], [second, 'conflict']] as const) {
        const started = await begin(owner, { origin });
        expect(started.status).toBe(200);
        const browserCookie = started.headers.get('set-cookie') ?? '';
        expect(browserCookie).toMatch(/HttpOnly/i);
        expect(browserCookie).toMatch(/SameSite=lax/i);
        const cookie = browserCookie.split(';')[0];
        const { message } = await started.json();
        expect(message).toContain(owner.address.toLowerCase());
        const signature = await owner.signMessage({ message });
        const signed = { action: 'authorize', account: owner.address, signature };
        expect((await postX(request(endpoint, signed, { origin }))).status).toBe(409);
        const wrong = await wallet().signMessage({ message });
        expect((await postX(request(endpoint, { ...signed, signature: wrong }, { origin, cookie }))).status).toBe(401);
        const authorized = await postX(request(endpoint, signed, { origin, cookie }));
        expect(authorized.status).toBe(200);
        const url = new URL((await authorized.json()).url);
        challenge = url.searchParams.get('code_challenge');
        expect(url.origin + url.pathname).toBe('https://x.com/i/oauth2/authorize');
        expect(url.searchParams.get('code_challenge_method')).toBe('S256');
        expect((await postX(request(endpoint, signed, { origin, cookie }))).status).toBe(409);

        const callback = `${endpoint}/callback?code=provider-code&state=${url.searchParams.get('state')}`;
        const ignored = await finishX(request(callback));
        expect(ignored.headers.get('location')).toBe(`${origin}/points?x=expired`);
        const response = await finishX(request(callback, undefined, { cookie }));
        expect(response.headers.get('location')).toBe(`${origin}/points?ref=${invite}&x=${expected}`);
        const replay = await finishX(request(callback, undefined, { cookie }));
        expect(replay.headers.get('location')).toBe(`${origin}/points?x=expired`);
      }
      expect(provider).toHaveBeenCalledTimes(4);
      expect(await prisma.walletXIdentity.count({ where: { xUserId: profileId } })).toBe(1);
      expect((await program(account)).xLinked).toBe(true);
      expect((await program(second)).xLinked).toBe(false);
    } finally {
      provider.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('preserves prior claims and requires linked wallets for future MOI and referrals', async () => {
    const [inviter, invitee, creator] = Array.from({ length: 3 }, wallet);
    const existing = execution(inviter, creator);
    const before = await recordClaim(prisma, existing, limits);
    const code = await createCode(inviter);
    vi.stubEnv('JEBI_REQUIRE_X_LINK', 'true');
    vi.stubEnv('JEBI_X_CLIENT_ID', 'test-client');
    vi.stubEnv('JEBI_X_CLIENT_SECRET', 'test-secret');
    try {
      expect((await act(invitee, 'accept-code', code)).status).toBe(403);
      const unlinked = execution(invitee, creator);
      await expect(recordClaim(prisma, unlinked, limits)).rejects.toMatchObject({ status: 403 });
      expect(await prisma.pointClaim.count({ where: { txHash: unlinked.txHash } })).toBe(0);
      expect(await recordClaim(prisma, existing, limits)).toMatchObject({ status: 'already', credits: before.credits });

      const linkedAt = new Date();
      const bind = (owner: Wallet) => prisma.walletXIdentity.create({ data: {
        account: owner.address.toLowerCase(), xUserId: BigInt(`0x${randomBytes(8).toString('hex')}`).toString(), linkedAt,
      } });
      await bind(invitee);
      expect((await act(invitee, 'accept-code', code)).status).toBe(409);
      await bind(inviter);
      expect((await act(invitee, 'accept-code', code)).status).toBe(200);
      await expect(recordClaim(prisma, execution(invitee, creator, { minedAt: new Date(linkedAt.getTime() - 1) }), limits)).rejects.toMatchObject({ status: 422 });

      const run = await recordClaim(prisma, execution(invitee, creator), limits);
      expect(run.credits.map(({ reason, points }) => [reason, points])).toEqual([
        [POINT_REASONS.execute, 10], [POINT_REASONS.referralInvitee, 10], [POINT_REASONS.referralInviter, 20],
      ]);
      await bind(creator);
      const next = await recordClaim(prisma, execution(invitee, creator), limits);
      expect(next.credits.map(({ reason, points }) => [reason, points])).toEqual([
        [POINT_REASONS.execute, 10], [POINT_REASONS.creatorExecute, 5],
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('holds MOI back until the linked X account is 30 days old', async () => {
    const [young, old, creator] = Array.from({ length: 3 }, wallet);
    const DAY = 86_400_000;
    const linkedAt = new Date(Date.now() - 60_000);
    const bind = (owner: Wallet, xCreatedAt: Date | null) => prisma.walletXIdentity.create({ data: {
      account: owner.address.toLowerCase(), xUserId: `age-${randomBytes(8).toString('hex')}`, linkedAt, xCreatedAt,
    } });
    vi.stubEnv('JEBI_REQUIRE_X_LINK', 'true');
    vi.stubEnv('JEBI_X_CLIENT_ID', 'test-client');
    vi.stubEnv('JEBI_X_CLIENT_SECRET', 'test-secret');
    try {
      // The runner's X account is ten days old: linked, but nothing is credited or recorded.
      const created = new Date(linkedAt.getTime() - 10 * DAY);
      await bind(young, created);
      await bind(creator, new Date(linkedAt.getTime() - 400 * DAY));
      const early = execution(young, creator);
      await expect(recordClaim(prisma, early, limits)).rejects.toMatchObject({ status: 403, message: expect.stringContaining(new Date(created.getTime() + 30 * DAY).toISOString().slice(0, 10)) });
      expect(await prisma.pointClaim.count({ where: { txHash: early.txHash } })).toBe(0);
      expect((await program(young)).xEarnsFrom).toBe(new Date(created.getTime() + 30 * DAY).toISOString());

      // Once the account turns 30 days old, a run mined after that moment earns; the earlier one never does.
      await prisma.walletXIdentity.update({ where: { account: young.address.toLowerCase() }, data: { xCreatedAt: new Date(linkedAt.getTime() - 30 * DAY) } });
      expect((await recordClaim(prisma, execution(young, creator), limits)).credits.map(({ reason, points }) => [reason, points])).toEqual([
        [POINT_REASONS.execute, 10], [POINT_REASONS.creatorExecute, 5],
      ]);
      expect((await program(young)).xEarnsFrom).toBeNull();

      // An old runner on a card whose creator's X account is new: the runner earns, the creator does not.
      const newCreator = wallet();
      await bind(old, null);
      await bind(newCreator, new Date(linkedAt.getTime() - 3 * DAY));
      expect((await recordClaim(prisma, execution(old, newCreator), limits)).credits.map(({ reason, points }) => [reason, points])).toEqual([
        [POINT_REASONS.execute, 10],
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('MOI rank sharing', () => {
  async function find(account: string) {
    const { GET } = await import('../../../src/app/api/points/rank/[account]/route');
    return GET(request(`/api/points/rank/${account}`), { params: Promise.resolve({ account }) });
  }

  it('returns an unranked card for a fresh wallet and ranks it after it earns MOI', async () => {
    const { address } = wallet();
    const account = address.toLowerCase();
    const expected = { standing: { account, rank: null, points: 0 } };
    const empty = await find(address);
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual(expected);

    const event = await prisma.pointEvent.create({ data: { account, reason: POINT_REASONS.execute, points: 0 } });
    try {
      expect(await (await find(address)).json()).toEqual(expected);
      await prisma.pointEvent.update({ where: { id: event.id }, data: { points: 10 } });
      const { standing } = await (await find(address)).json();
      expect(standing).toEqual({ account, rank: expect.any(Number), points: 10 });
      expect(standing.rank).toBeGreaterThan(0);
    } finally {
      await prisma.pointEvent.delete({ where: { id: event.id } });
    }
    expect((await find('invalid')).status).toBe(400);
  });

  it('finds the same global position as the leaderboard even beyond the top 20', async () => {
    const prefix = randomBytes(19).toString('hex');
    const accounts = Array.from({ length: 23 }, (_, i) => `0x${prefix}${i.toString(16).padStart(2, '0')}`);
    await prisma.pointEvent.createMany({
      data: accounts.map((account) => ({ account, reason: POINT_REASONS.execute, points: 1_000_000 })),
    });
    try {
      const board = await (await getLeaderboard(request('/api/points/leaderboard?limit=25'))).json();
      const account = accounts[22]!;
      const expected = { account, rank: 23, points: 1_000_000 };
      expect(board.leaderboard[22]).toEqual(expected);
      expect(await (await find(`0x${account.slice(2).toUpperCase()}`)).json()).toEqual({ standing: expected });
      const page = await (await getLeaderboard(request('/api/points/leaderboard?limit=6&page=4&badges=1'))).json();
      expect(page.leaderboard).toEqual(board.leaderboard.slice(18, 24));
      expect(page.pagination).toMatchObject({ page: 4, pageSize: 6, totalPages: expect.any(Number) });
      expect(page.badges[account]).toContain('firstFlight');
      expect(board.pagination).toBeUndefined();

      const last = await (await getLeaderboard(request('/api/points/leaderboard?limit=6&page=1000'))).json();
      expect(last.pagination.page).toBe(last.pagination.totalPages);
      expect(last.leaderboard.at(-1).rank).toBe(last.pagination.total);
      expect((await getLeaderboard(request('/api/points/leaderboard?page=0'))).status).toBe(400);
    } finally {
      await prisma.pointEvent.deleteMany({ where: { account: { in: accounts } } });
    }
  });
});
