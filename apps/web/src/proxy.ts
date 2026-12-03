import { NextResponse, type NextRequest } from 'next/server';
import { embedEnv, frameAncestors } from './lib/embed-partners';

/**
 * Card embeds: /embed/* is the only route a partner page may frame. Its framing policy is read at
 * runtime from JEBI_EMBED_PARTNERS (next.config.ts headers are fixed at build), so an operator can
 * add a partner or turn framing off with an env change. Empty or malformed = frame-ancestors 'none'.
 * `no-store` keeps any cache in front of the service from serving a stale policy.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function proxy(_request: NextRequest) {
  const res = NextResponse.next();
  res.headers.set('Content-Security-Policy', frameAncestors(embedEnv().partners));
  res.headers.set('Cache-Control', 'private, no-store');
  return res;
}

export const config = {
  matcher: ['/embed/:path+'],
};
