/**
 * Headers every JSON API response carries: open CORS (no endpoint relies on cookies or origin) and
 * security headers (web audit production-readiness: nosniff, no framing, no active content).
 */
export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

/** Write endpoints: never cached. */
export const NO_STORE = { ...CORS_HEADERS, 'Cache-Control': 'no-store' };
