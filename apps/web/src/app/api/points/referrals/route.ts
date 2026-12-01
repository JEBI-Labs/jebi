import { NextRequest } from 'next/server';
import { verifyMessage, type Hex } from 'viem';
import { errorReply, fail, json, options, rateLimit, readJson } from '@/lib/http';
import { prisma } from '@/lib/db';
import { INVITE_CODE_RE, SIGNATURE_MAX_AGE_SECONDS, referralMessage } from '@/lib/moi-program';
import { ACCOUNT_RE } from '@/lib/points';
import { applyReferralAction, readMoiProgram } from '@/lib/referrals';
import { CONFIG, giwaClient } from '@/lib/server-config';

export const OPTIONS = options;

export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'moi-program', 'read');
    const account = req.nextUrl.searchParams.get('account')?.trim().toLowerCase() ?? '';
    if (!ACCOUNT_RE.test(account)) return fail('Invalid wallet address.');
    return json(await readMoiProgram(prisma, account), 200, { 'Cache-Control': 'no-store' });
  } catch (error) {
    return errorReply(error, 'points.referrals');
  }
}

export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'moi-program', 'write');
    const body = await readJson<Record<string, unknown>>(req, 8192);
    if (!body || typeof body !== 'object') return fail('Invalid request.');
    const { account, action, issuedAt, signature } = body;
    if (typeof account !== 'string' || !ACCOUNT_RE.test(account)) return fail('Invalid wallet address.');
    if (action !== 'create-code' && action !== 'accept-code') return fail('Invalid referral action.');
    const code = typeof body.code === 'string' ? body.code.trim().toLowerCase() : '';
    if (action === 'accept-code' && !INVITE_CODE_RE.test(code)) return fail('Invalid invite code.');
    const now = Math.floor(Date.now() / 1000);
    if (typeof issuedAt !== 'number' || !Number.isSafeInteger(issuedAt) || issuedAt < now - SIGNATURE_MAX_AGE_SECONDS || issuedAt > now + 15) {
      return fail('Signature expired. Please sign again.');
    }
    if (typeof signature !== 'string' || !/^0x(?:[0-9a-f]{2}){1,3072}$/i.test(signature)) return fail('Invalid wallet signature.');
    const address = account.toLowerCase() as `0x${string}`;
    rateLimit(req, 'moi-program-wallet', 'write', address);
    const message = referralMessage(CONFIG.baseUrl, address, action, code, issuedAt);
    const proof = { address, message, signature: signature as Hex };
    const recovered = signature.length === 132 && await verifyMessage(proof).catch(() => false);
    if (!recovered && !await giwaClient.verifyMessage(proof)) return fail('Wallet signature did not match.', 401);
    return json(await applyReferralAction(prisma, address, action, code), 200, { 'Cache-Control': 'no-store' });
  } catch (error) {
    return errorReply(error, 'points.referrals');
  }
}
