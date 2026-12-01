import { type NextRequest } from 'next/server';
import { errorReply, fail, json, rateLimit, readJson } from '@/lib/http';
import { ACCOUNT_RE } from '@/lib/points';
import { INVITE_CODE_RE } from '@/lib/moi-program';
import { CONFIG } from '@/lib/server-config';
import { isWalletSignature, verifyWalletProof } from '@/lib/wallet-proof';
import { authorizeXFlow, beginXFlow, hashFlow, X_LINK_SECONDS, X_LINK_TOKEN_RE, xFlowCookie, xOAuthConfig, xWalletMessage } from '@/lib/x-identity';

export async function POST(req: NextRequest) {
  try {
    if (req.headers.get('origin') !== CONFIG.baseUrl) return fail('Start from the JEBI Points page.', 403);
    const oauth = xOAuthConfig();
    if (!oauth) return fail('X linking is temporarily unavailable.', 503);
    const body = await readJson<{ action?: unknown; account?: unknown; invite?: unknown; signature?: unknown }>(req, 8192);
    if (typeof body?.account !== 'string' || !ACCOUNT_RE.test(body.account)) return fail('Invalid wallet address.');
    const account = body.account.toLowerCase() as `0x${string}`;
    rateLimit(req, 'x-link', 'write', account);
    const cookie = xFlowCookie();
    if (body.action === 'begin') {
      const invite = typeof body.invite === 'string' && INVITE_CODE_RE.test(body.invite) ? body.invite : undefined;
      const flow = await beginXFlow(account, invite);
      const response = json({ message: flow.message }, 200, { 'Cache-Control': 'no-store' });
      response.cookies.set({ ...cookie, value: flow.cookie, maxAge: X_LINK_SECONDS });
      return response;
    }
    if (body.action !== 'authorize') return fail('Invalid X link action.');
    const browserToken = req.cookies.get(cookie.name)?.value;
    if (!browserToken || !X_LINK_TOKEN_RE.test(browserToken)) return fail('This wallet challenge expired. Start again.', 409);
    if (!isWalletSignature(body.signature)) return fail('Invalid wallet signature.');
    if (!await verifyWalletProof(account, xWalletMessage(account, hashFlow(browserToken)), body.signature)) return fail('Wallet signature did not match.', 401);
    const url = await authorizeXFlow(browserToken, account, oauth);
    return json({ url }, 200, { 'Cache-Control': 'no-store' });
  } catch (error) {
    return errorReply(error, 'identity.x');
  }
}
