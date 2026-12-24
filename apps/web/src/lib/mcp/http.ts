/**
 * Who may talk to /mcp from a browser, and the headers it answers with.
 *
 * The MCP transport asks servers to check Origin (403 when present and not allowed) and Host. Chat
 * apps call from their own servers and send no Origin; the list below is for the ones that call from
 * the page, and for MCP Inspector on localhost. Everything served is public and no cookie is read,
 * so an entry here grants no access to anything private.
 */
import { JEBI_ORIGINS } from '../cards';
import { CORS_HEADERS } from '../cors';
import { baseUrl } from '../server-config';

const CHAT_ORIGINS = ['https://claude.ai', 'https://claude.com', 'https://chatgpt.com', 'https://gemini.google.com'];
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

const origins = new Set([...JEBI_ORIGINS, new URL(baseUrl).origin, ...CHAT_ORIGINS]);
const hosts = new Set([...JEBI_ORIGINS, baseUrl].map((o) => new URL(o).host));

export function originAllowed(origin: string | null): boolean {
  if (origin === null || origins.has(origin)) return true;
  try {
    return LOCAL.test(new URL(origin).hostname);
  } catch {
    return false;
  }
}

export function hostAllowed(host: string | null): boolean {
  if (!host) return false;
  if (hosts.has(host.toLowerCase())) return true;
  // RENDER_EXTERNAL_HOSTNAME: the service's own name on Render, for a deploy under another name.
  if (process.env.RENDER_EXTERNAL_HOSTNAME && host.toLowerCase() === process.env.RENDER_EXTERNAL_HOSTNAME.toLowerCase()) return true;
  return LOCAL.test(host.toLowerCase().replace(/:\d+$/, ''));
}

/** Response headers: the API's security headers, never cached, CORS for the caller's own origin only. */
export function mcpHeaders(origin: string | null): Record<string, string> {
  const { 'Access-Control-Allow-Origin': _any, ...base } = CORS_HEADERS;
  void _any;
  return {
    ...base,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, MCP-Protocol-Version, Mcp-Session-Id, Mcp-Method, Mcp-Name, Last-Event-ID',
    'Access-Control-Expose-Headers': 'Retry-After',
    'Access-Control-Max-Age': '600',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    ...(origin && originAllowed(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
  };
}
