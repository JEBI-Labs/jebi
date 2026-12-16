import { NextRequest } from 'next/server';
import { customAlphabet } from 'nanoid';
import { prisma } from '@/lib/db';
import { validateCreateCard, verifyCardSignature } from '@/lib/cards';
import { CONFIG, baseUrl, giwaClient } from '@/lib/server-config';
import { ownImageId } from '@/lib/images';
import { errorReply, fail, json, options, rateLimit, readJson } from '@/lib/http';
import { logEvent } from '@/lib/log';
import { cardContentHash } from '@jebi/core';
import { addressVariants } from '@/lib/cards';
import { cardSignature } from '@/lib/card-signature';

const nano = customAlphabet('0123456789abcdefghjkmnpqrstvwxyz', 8);

export const OPTIONS = options;

/**
 * POST /api/blinks — publish a card. Only registry ('chain') cards; the body is validated strictly
 * (lib/cards.ts) and must carry the creator's EIP-712 PublishCard signature over the content hash
 * (`issuedAt`, `signature`; web audit C-2). Publishing earns no points by itself: the creator's
 * +20 lands on the card's first verified run by someone else (M-1).
 */
export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'blinks', 'write');
    const body = await readJson(req);
    const result = validateCreateCard(body, { baseUrl: CONFIG.baseUrl });
    if (!result.ok) return fail(result.error);
    rateLimit(req, 'blinks', 'write', result.data.creator);
    const bad = await verifyCardSignature(result.content, result.signature, Math.floor(Date.now() / 1000),
      (args) => giwaClient.verifyTypedData(args as unknown as Parameters<typeof giwaClient.verifyTypedData>[0]));
    if (bad) {
      logEvent('card_refused', { reason: 'signature', creator: result.data.creator }, 'warn');
      return fail(bad, 401);
    }
    const { params, ...fields } = result.data;
    const contentHash = cardContentHash(result.content);
    if (await prisma.blink.findUnique({ where: { contentHash }, select: { id: true } })) return fail('this signed card was already published', 409);
    const shortId = nano();
    // An uploaded picture on this site's image server (docs/images.md) must exist and not be taken
    // down; it is marked used so it is never pruned. Preset URLs are accepted as they are.
    const imageId = ownImageId(fields.icon, baseUrl);
    if (imageId && !(await prisma.uploadedImage.findFirst({ where: { id: imageId, removedAt: null }, select: { id: true } }))) {
      return fail('picture not found: upload it again');
    }
    const [blink] = await prisma.$transaction([
      prisma.blink.create({
        data: {
          shortId, ...fields, params: JSON.stringify(params),
          contentHash, signature: result.signature, signedAt: new Date(result.content.issuedAt * 1000), legacy: false,
        },
      }),
      ...(imageId ? [prisma.uploadedImage.updateMany({ where: { id: imageId, usedByCard: null }, data: { usedByCard: shortId } })] : []),
    ]);
    // An identical card of the same creator (same blocks and params, any wording) means no second
    // creation bonus (lib/points-ledger.ts), unless JEBI verified the creator: say so now.
    const sig = cardSignature(blink.template, blink.params);
    const duplicate = !CONFIG.verifiedCreators.includes(fields.creator.toLowerCase()) && (await prisma.blink.findMany({
      where: { creator: { in: addressVariants(fields.creator) }, shortId: { not: shortId } },
      select: { template: true, params: true },
    })).some((r) => cardSignature(r.template, r.params) === sig);
    logEvent('card_created', { shortId, creator: fields.creator, duplicate });
    return json({
      shortId: blink.shortId, url: `${baseUrl}/b/${blink.shortId}`,
      // Nothing is awarded for publishing; the bonus is paid on the first run by someone else, once
      // per distinct card and at most a few a day (JEBI_POINTS_CARD_CREATE_DAILY_PER_CREATOR).
      points: { account: fields.creator, awarded: 0, onFirstRun: duplicate ? 0 : 20, ...(duplicate ? { duplicate: true } : {}) },
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return fail('this signed card was already published', 409);
    return errorReply(e, 'blinks');
  }
}
