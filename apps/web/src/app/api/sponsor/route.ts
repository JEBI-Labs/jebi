import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { parseSponsorRequest, submitSponsored, SponsorError } from '@/lib/sponsor';
import { submitDeps } from '@/lib/sponsor-deps';
import { errorReply, fail, json, options, rateLimit, readJson } from '@/lib/http';

export const OPTIONS = options;

/**
 * POST /api/sponsor { shortId, stage, account, nonce, deadline, signature, params? } — the JEBI
 * relayer sends this card step for the signer and pays the gas. The signature is an EIP-712
 * SponsoredCall (domain version 2 with this deployment's salt) over the call the server derives
 * itself (client calldata is never used).
 * → { txHash, remaining } | { error } (400 bad request, 401 bad signature, 403 policy, 429 cool-down,
 * 409 nonce reused, 503 paused, 502 send failed, 404 when sponsorship is off).
 */
export async function POST(req: NextRequest) {
  const deps = submitDeps();
  if (!deps) return fail('sponsorship is not enabled', 404);
  try {
    rateLimit(req, 'sponsor', 'write');
    const request = parseSponsorRequest(await readJson(req, 8192));
    rateLimit(req, 'sponsor', 'write', request.account);
    const blink = await prisma.blink.findUnique({ where: { shortId: request.shortId } });
    if (!blink) return fail('not found', 404);
    if (blink.deletedAt) return fail('this card was deleted', 410);
    return json(await submitSponsored(blink, request, deps), 200, { 'Cache-Control': 'no-store' });
  } catch (e) {
    // Never echo internals: only our own SponsorError messages reach the client.
    if (e instanceof SponsorError) return fail(e.status >= 500 && e.status !== 502 && e.status !== 503 ? 'sponsorship failed' : e.message, e.status);
    return errorReply(e, 'sponsor');
  }
}
