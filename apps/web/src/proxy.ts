import { NextResponse, type NextRequest } from 'next/server';
import { EMBED_PATH_RE, embedEnv, frameAncestors } from './lib/embed-partners';

/**
 * Framing policy for every page (docs/operations.md "Card embeds"). Exactly /embed/<shortId>
 * (case-sensitive, see EMBED_PATH_RE) may be framed, by the JEBI_EMBED_PARTNERS origins read at
 * runtime (next.config.ts headers are fixed at build); empty or malformed = 'none'. Everything
 * else gets X-Frame-Options: DENY and frame-ancestors 'none', whatever the path's letter case
 * (next.config.ts header sources match case-insensitively, routes do not).
 *
 * /api/* routes set their own CSP (lib/cors.ts); they only get X-Frame-Options here, which also
 * covers an /api/ 404 page.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const res = NextResponse.next();
  if (EMBED_PATH_RE.test(pathname)) {
    res.headers.set('Content-Security-Policy', frameAncestors(embedEnv().partners));
    // No cache in front of the service may serve a stale policy.
    res.headers.set('Cache-Control', 'private, no-store');
    return res;
  }
  res.headers.set('X-Frame-Options', 'DENY');
  if (!pathname.startsWith('/api/')) res.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  return res;
}

export const config = {
  // Every path except build assets and image optimisation.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
