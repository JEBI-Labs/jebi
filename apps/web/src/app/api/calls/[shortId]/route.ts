import { NextRequest } from 'next/server';
import { checkDojang } from '@jebi/core';
import { prisma } from '@/lib/db';
import { isPartner } from '@/lib/partners';
import { toGetResponse, toPostResponse, precheckPost, quotePost, ratePost, CallError } from '@/lib/call-logic';
import { signedKrwRate } from '@/lib/krw-rate';
import { registryRecords } from '@/lib/onchain-registry';
import { relayerAddress } from '@/lib/relayer';
import { baseUrl, demoAttestations, giwaClient, router, routerV2, stampSchemaUid } from '@/lib/server-config';
import { errorReply, fail, json, options, rateLimit, readJson } from '@/lib/http';

export const OPTIONS = options;

const NOT_VERIFIED = { verified: false, source: null } as const;

export async function GET(req: NextRequest, ctx: { params: Promise<{ shortId: string }> }) {
  try {
    rateLimit(req, 'calls', 'read');
    const { shortId } = await ctx.params;
    const blink = await prisma.blink.findUnique({ where: { shortId } });
    if (!blink) return fail('not found', 404);
    if (blink.deletedAt) return fail('this card was deleted', 410);
    // Flow/chain cards address a single stage per request; other templates ignore it.
    const rawStage = req.nextUrl.searchParams.get('stage');
    if (rawStage !== null && !/^\d{1,2}$/.test(rawStage)) return fail('invalid stage');
    const stage = rawStage === null ? undefined : Number(rawStage);
    // Web audit C-2: the creator's trust mark only for a card the creator signed.
    const dojang = blink.legacy ? NOT_VERIFIED : await checkDojang(giwaClient, blink.creator as `0x${string}`, demoAttestations);
    return json(toGetResponse(blink, { baseUrl, dojang, signed: !blink.legacy, partner: isPartner(blink.creator), stage, router, routerV2, onchain: await registryRecords(), sponsor: !!relayerAddress }));
  } catch (e) {
    if (e instanceof CallError) return fail(e.status >= 500 ? 'this card cannot be shown' : e.message, e.status);
    return errorReply(e, 'calls.get');
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ shortId: string }> }) {
  try {
    rateLimit(req, 'calls', 'read');
    const { shortId } = await ctx.params;
    const blink = await prisma.blink.findUnique({ where: { shortId } });
    if (!blink) return fail('not found', 404);
    if (blink.deletedAt) return fail('this card was deleted', 410);
    const { account } = await readJson<{ account?: string }>(req, 4096);
    if (!/^0x[0-9a-fA-F]{40}$/.test(account ?? '')) throw new CallError('invalid account');
    const query = Object.fromEntries(req.nextUrl.searchParams);
    // A graduated Ammora curve, or a wallet Ammora staking does not admit: say so on the card.
    await precheckPost(blink, query, account as `0x${string}`, giwaClient);
    const now = BigInt(Math.floor(Date.now() / 1000));
    // A buy with a quoted minimum: priced now, or not built at all (never sent with a floor of 1).
    const quotes = await quotePost(blink, query, account as `0x${string}`, giwaClient, { now, router, routerV2 });
    const krwRate = await ratePost(blink, query, signedKrwRate);
    const res = toPostResponse(blink, query, account as `0x${string}`, {
      baseUrl,
      stampSchemaUid,
      now,
      demoAttestations,
      router,
      routerV2,
      quotes,
      krwRate,
    });
    return json(res);
  } catch (e) {
    if (e instanceof CallError) return fail(e.status >= 500 ? 'this card cannot be built' : e.message, e.status);
    return errorReply(e, 'calls.post');
  }
}
