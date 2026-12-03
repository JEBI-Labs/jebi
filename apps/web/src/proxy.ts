import { NextResponse, type NextRequest } from 'next/server';
import { classifyFrame, EMBED_PATH_RE, embedEnv, frameAncestorsFor } from './lib/embed-partners';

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
    const env = embedEnv();
    // Open embeds (JEBI_EMBED_OPEN): a partner's Referer gets that partner's origins only, anything
    // else `https:` and restricted mode (the page classifies the same way). Off: the allowlist.
    res.headers.set('Content-Security-Policy', frameAncestorsFor(classifyFrame(request.headers.get('referer'), env), env));
    // The policy depends on the Referer: no cache may keep it. `no-store` is what guarantees that;
    // `Vary: Referer` is sent too, but Next 16 replaces Vary on app pages with its own list
    // (build/templates/app-page.js), so it is not relied on.
    res.headers.set('Cache-Control', 'private, no-store');
    res.headers.set('Vary', 'Referer');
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
