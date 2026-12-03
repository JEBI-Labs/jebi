import type { NextConfig } from "next";

/**
 * Security headers for pages and static files. API routes set their own (lib/cors.ts: open CORS,
 * nosniff, no framing, `default-src 'none'`), so they only get HSTS here and keep their CORS.
 *
 * No full Content-Security-Policy on pages: Next's inline bootstrap scripts would need a nonce
 * (which turns every page into a per-request render), and browser wallets inject scripts and talk
 * to the page in ways a strict script-src breaks. The CSP below only forbids framing.
 */
const HSTS = { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" };

const PAGE_HEADERS = [
  HSTS,
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
];

/**
 * Card embeds (/embed/<shortId>, docs/operations.md "Card embeds"): the same headers minus the two
 * that forbid framing; proxy.ts adds `frame-ancestors` from JEBI_EMBED_PARTNERS at runtime. The
 * page rule must not match /embed/: its CSP would be sent too, and with two policies 'none' wins.
 */
const EMBED_HEADERS = PAGE_HEADERS.filter((h) => h.key !== "X-Frame-Options" && h.key !== "Content-Security-Policy");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      // Everything except /api/* and /embed/*.
      { source: "/((?!api/|embed/).*)", headers: PAGE_HEADERS },
      { source: "/embed/:path+", headers: EMBED_HEADERS },
      { source: "/api/:path*", headers: [HSTS] },
    ];
  },
};

export default nextConfig;
