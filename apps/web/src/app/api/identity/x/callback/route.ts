import { NextResponse, type NextRequest } from 'next/server';
import { logEvent } from '@/lib/log';
import { CONFIG } from '@/lib/server-config';
import { bindXIdentity, consumeXFlow, X_LINK_TOKEN_RE, XProviderError, xFlowCookie, xOAuthConfig, xUserId } from '@/lib/x-identity';

export async function GET(req: NextRequest) {
  const cookie = xFlowCookie();
  const browserToken = req.cookies.get(cookie.name)?.value;
  const state = req.nextUrl.searchParams.get('state');
  const points = new URL('/points', CONFIG.baseUrl);
  let outcome = 'expired';
  let phase = 'session';
  let providerStatus: number | undefined;
  let clearCookie = false;
  try {
    if (browserToken && X_LINK_TOKEN_RE.test(browserToken) && state && X_LINK_TOKEN_RE.test(state)) {
      const flow = await consumeXFlow(browserToken, state);
      if (flow) {
        clearCookie = true;
        if (flow.invite) points.searchParams.set('ref', flow.invite);
        const code = req.nextUrl.searchParams.get('code');
        const oauth = xOAuthConfig();
        phase = 'authorization';
        if (req.nextUrl.searchParams.get('error') === 'access_denied') outcome = 'cancelled';
        else if (code && code.length <= 1024 && oauth) {
          const userId = await xUserId(code, flow.codeVerifier, oauth);
          phase = 'binding';
          outcome = await bindXIdentity(flow.account, userId) ? 'linked' : 'conflict';
        } else outcome = 'unavailable';
      }
    }
  } catch (error) {
    outcome = 'unavailable';
    if (error instanceof XProviderError) {
      phase = error.phase;
      providerStatus = error.status;
    }
  }
  logEvent('x_link_callback', { outcome, phase, providerStatus });
  points.searchParams.set('x', outcome);
  const response = NextResponse.redirect(points, { status: 303, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  if (clearCookie) response.cookies.set({ ...cookie, value: '', maxAge: 0 });
  return response;
}
