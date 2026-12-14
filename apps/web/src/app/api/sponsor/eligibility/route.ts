import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { checkEligibility, SponsorError } from '@/lib/sponsor';
import { sponsorDeps } from '@/lib/sponsor-deps';
import { errorReply, fail, json, options, rateLimit } from '@/lib/http';

export const OPTIONS = options;

/**
 * GET /api/sponsor/eligibility?account=&shortId=&stage=&{param}= — whether the JEBI relayer would
 * pay the gas for this wallet on this step: { eligible, reason?, remaining, call? } where `call`
 * carries { target, dataHash, salt } (the EIP-712 domain salt of this deployment). With
 * JEBI_RELAYER_KEY unset: { eligible: false, reason: 'sponsorship is not enabled' }.
 */
export async function GET(req: NextRequest) {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const { account = '', shortId = '', stage = '0', ...params } = sp;
  const deps = sponsorDeps();
  if (!deps) return json({ eligible: false, reason: 'sponsorship is not enabled', remaining: 0 });
  try {
    rateLimit(req, 'eligibility', 'read', /^0x[0-9a-fA-F]{40}$/.test(account) ? account : null);
    if (!/^[0-9a-z]{4,16}$/.test(shortId)) return fail('not found', 404);
    if (!/^\d{1,2}$/.test(stage)) return fail('invalid stage');
    if (Object.keys(params).length > 16 || Object.values(params).some((v) => v.length > 256)) return fail('invalid params');
    const blink = await prisma.blink.findUnique({ where: { shortId } });
    if (!blink) return fail('not found', 404);
    if (blink.deletedAt) return fail('this card was deleted', 410);
    return json(await checkEligibility(blink, Number(stage), account, params, deps), 200, { 'Cache-Control': 'no-store' });
  } catch (e) {
    if (e instanceof SponsorError) return fail(e.status >= 500 ? 'sponsorship check failed' : e.message, e.status);
    return errorReply(e, 'sponsor.eligibility');
  }
}
