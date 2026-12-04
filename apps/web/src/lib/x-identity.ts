import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { CHAIN_ID } from '@jebi/core';
import { CONFIG } from './server-config';
import { HttpError } from './http';
import { prisma } from './db';
import { type Tx } from './reservation';
import { X_MIN_ACCOUNT_AGE_DAYS } from './moi-program';

export { X_MIN_ACCOUNT_AGE_DAYS };

export const X_LINK_SECONDS = 600;
export const X_LINK_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const X_LINK_CALLBACK = '/api/identity/x/callback';
export const X_LINK_REQUIRED = 'Link X on the Points page before earning MOI.';
const DAY_MS = 86_400_000;
const SNOWFLAKE_EPOCH_MS = 1288834974657n;

/**
 * When an X account was created, from its id alone: X ids are snowflakes, whose bits above the low
 * 22 are milliseconds since the X epoch (2010-11-04). Ids from before X moved users to snowflakes
 * are small sequence numbers with no time in them: null, and such an account is years old.
 */
export function xAccountCreatedAt(userId: string): Date | null {
  if (!/^[1-9]\d{15,31}$/.test(userId)) return null;
  const ms = Number((BigInt(userId) >> 22n) + SNOWFLAKE_EPOCH_MS);
  return Number.isFinite(ms) && ms <= 8.64e15 ? new Date(ms) : null;
}

/** From when a linked wallet earns: since it linked X, and not before the X account is old enough. */
export function earnsFrom(identity: { linkedAt: Date; xCreatedAt: Date | null }): Date {
  const mature = identity.xCreatedAt ? identity.xCreatedAt.getTime() + X_MIN_ACCOUNT_AGE_DAYS * DAY_MS : 0;
  return new Date(Math.max(identity.linkedAt.getTime(), mature));
}
export const xTooNew = (earns: Date) => `X accounts newer than ${X_MIN_ACCOUNT_AGE_DAYS} days do not earn MOI yet. Yours starts earning on ${earns.toISOString().slice(0, 10)} (UTC).`;

export const pointsRequireX = () => process.env.JEBI_REQUIRE_X_LINK === 'true' && !!xOAuthConfig();

export function xOAuthConfig() {
  const clientId = process.env.JEBI_X_CLIENT_ID?.trim();
  const clientSecret = process.env.JEBI_X_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return undefined;
  return { clientId, clientSecret, redirectUri: `${CONFIG.baseUrl}${X_LINK_CALLBACK}` };
}

const token = () => randomBytes(32).toString('base64url');
export const hashFlow = (value: string) => createHash('sha256').update(value).digest('base64url');

export const xFlowCookie = () => ({
  name: CONFIG.baseUrl.startsWith('https://') ? '__Host-jebi-x-flow' : 'jebi-x-flow',
  httpOnly: true,
  secure: CONFIG.baseUrl.startsWith('https://'),
  sameSite: 'lax' as const,
  path: '/',
});

export function xWalletMessage(account: string, key: string) {
  return ['JEBI Link X Account', `Site: ${CONFIG.baseUrl}`, `Wallet: ${account}`, `Network: GIWA Sepolia (${CHAIN_ID})`, `Challenge: ${key}`].join('\n');
}

export function linkedAt(db: Pick<Tx, 'walletXIdentity'>, account: string) {
  return db.walletXIdentity.findUnique({ where: { account }, select: { linkedAt: true, xCreatedAt: true } });
}

export async function beginXFlow(account: string, invite?: string) {
  const cookie = token();
  const key = hashFlow(cookie);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + X_LINK_SECONDS * 1000);
  await prisma.$transaction([
    prisma.xLinkFlow.deleteMany({ where: { expiresAt: { lte: now } } }),
    prisma.xLinkFlow.create({ data: { key, account, invite, expiresAt } }),
  ]);
  return { cookie, message: xWalletMessage(account, key) };
}

export async function authorizeXFlow(cookie: string, account: string, oauth: NonNullable<ReturnType<typeof xOAuthConfig>>) {
  const state = token();
  const codeVerifier = token();
  const updated = await prisma.xLinkFlow.updateMany({
    where: { key: hashFlow(cookie), account, state: null, expiresAt: { gt: new Date() } },
    data: { state, codeVerifier },
  });
  if (updated.count !== 1) throw new HttpError(409, 'This wallet challenge expired. Start again.');

  const url = new URL('https://x.com/i/oauth2/authorize');
  url.search = new URLSearchParams({
    response_type: 'code', client_id: oauth.clientId, redirect_uri: oauth.redirectUri,
    scope: 'users.read tweet.read', state, code_challenge: hashFlow(codeVerifier), code_challenge_method: 'S256',
  }).toString().replaceAll('+', '%20');
  return url.href;
}

export async function consumeXFlow(cookie: string, state: string) {
  const where = { key: hashFlow(cookie), state, expiresAt: { gt: new Date() } };
  const flow = await prisma.xLinkFlow.findFirst({ where });
  if (!flow?.codeVerifier) return undefined;
  const deleted = await prisma.xLinkFlow.deleteMany({ where });
  return deleted.count === 1 ? { account: flow.account, invite: flow.invite, codeVerifier: flow.codeVerifier } : undefined;
}

export class XProviderError extends Error {
  constructor(readonly phase: 'exchange' | 'profile', readonly status?: number) {
    super('X account verification failed');
  }
}

export async function xUserId(code: string, codeVerifier: string, oauth: NonNullable<ReturnType<typeof xOAuthConfig>>) {
  const response = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8_000),
    headers: {
      Authorization: `Basic ${Buffer.from(`${oauth.clientId}:${oauth.clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: oauth.redirectUri, code_verifier: codeVerifier }),
  }).catch(() => { throw new XProviderError('exchange'); });
  if (!response.ok) throw new XProviderError('exchange', response.status);
  const accessToken = (await response.json().catch(() => null))?.access_token;
  if (typeof accessToken !== 'string' || !accessToken) throw new XProviderError('exchange', response.status);
  // Get My User is the free self-lookup. Use the token subject's ID without expansions.
  const profile = await fetch('https://api.x.com/2/users/me', {
    headers: { Authorization: `Bearer ${accessToken}` }, redirect: 'error', signal: AbortSignal.timeout(8_000), cache: 'no-store',
  }).catch(() => { throw new XProviderError('profile'); });
  if (!profile.ok) throw new XProviderError('profile', profile.status);
  const data = (await profile.json().catch(() => null))?.data;
  if (typeof data?.id !== 'string' || !/^[1-9]\d{0,31}$/.test(data.id)) throw new XProviderError('profile', profile.status);
  return data.id;
}

export async function bindXIdentity(account: string, userId: string): Promise<boolean> {
  try {
    await prisma.walletXIdentity.create({ data: { account, xUserId: userId, xCreatedAt: xAccountCreatedAt(userId) } });
    return true;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
    const existing = await prisma.walletXIdentity.findUnique({ where: { account }, select: { xUserId: true } });
    return existing?.xUserId === userId;
  }
}
