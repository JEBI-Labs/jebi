import { NextResponse, type NextRequest } from 'next/server';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { RUN_ID_RE } from '@/lib/chat-run';
import { HttpError, clientIp, rateLimit, readJson } from '@/lib/http';
import { logError, logEvent } from '@/lib/log';
import { limiter } from '@/lib/rate-limit';
import { CONFIG, baseUrl } from '@/lib/server-config';
import { hostAllowed, mcpHeaders, originAllowed } from '@/lib/mcp/http';
import { createJebiMcpServer } from '@/lib/mcp/server';

/**
 * The remote MCP server (docs/web.md): Streamable HTTP, stateless, no login. Read only: it finds,
 * shows and prepares cards, and never signs, sends or stores anything.
 */
const handler = createMcpHandler(createJebiMcpServer, {
  // Nothing here ever changes mid-connection, so no long-lived subscription streams.
  maxSubscriptions: 0,
  // Mostly a client's own mistakes (tool faults are logged in lib/mcp/server.ts).
  onerror: (e) => logEvent('mcp_refused', { message: e.message.slice(0, 200) }, 'warn'),
});

/**
 * One chat-app session opens with several cheap messages (initialize, tools/list, resources/read),
 * and a chat app's users share its servers' addresses, so messages get this many times the read limit.
 * Tool calls, which reach the database, also count against the plain read limit.
 */
const MESSAGE_ALLOWANCE = 5;

/**
 * The card in a chat asks every few seconds how its run went, from the chat app's shared address. That is
 * one read by primary key, so it counts per run and not against everyone's tool calls.
 */
const RUN_CHECKS_PER_MINUTE = 30;
function runAsked(params: unknown): string | null {
  const p = params as { name?: unknown; arguments?: { run?: unknown } } | null | undefined;
  return p?.name === 'run_result' && typeof p.arguments?.run === 'string' && RUN_ID_RE.test(p.arguments.run) ? p.arguments.run : null;
}

const rpcError = (req: Request, status: number, code: number, message: string, extra: Record<string, string> = {}, id: unknown = null) =>
  NextResponse.json({ jsonrpc: '2.0', error: { code, message }, id }, { status, headers: { ...mcpHeaders(req.headers.get('origin')), ...extra } });

/** A refusal when Host or Origin is not one of ours or a known chat app's. */
function refused(req: Request): NextResponse | null {
  if (!hostAllowed(req.headers.get('host'))) return rpcError(req, 403, -32000, 'host not allowed');
  if (!originAllowed(req.headers.get('origin'))) return rpcError(req, 403, -32000, 'origin not allowed');
  return null;
}

export async function OPTIONS(req: NextRequest) {
  return refused(req) ?? new NextResponse(null, { status: 204, headers: mcpHeaders(req.headers.get('origin')) });
}

export async function POST(req: NextRequest) {
  const no = refused(req);
  if (no) return no;
  let id: unknown = null;
  try {
    const rl = CONFIG.rateLimits;
    if (rl.enabled) {
      const all = limiter.hit(`mcp:ip:${clientIp(req)}`, rl.readPerMinute * MESSAGE_ALLOWANCE);
      if (!all.ok) throw new HttpError(429, 'too many requests: slow down and retry in a minute', { 'Retry-After': String(all.retryAfter) });
    }
    const body = await readJson(req);
    // Clients on protocol 2025-03-26 may send a batch: every call in it counts.
    const messages = (Array.isArray(body) ? body : [body]) as { id?: unknown; method?: unknown; params?: unknown }[];
    if (!Array.isArray(body)) id = (body as { id?: unknown } | null)?.id ?? null;
    for (const m of messages) {
      if (m?.method !== 'tools/call') continue;
      const run = runAsked(m.params);
      if (!run) rateLimit(req, 'mcp-call', 'read');
      else if (rl.enabled && !limiter.hit(`mcp-run:${run}`, RUN_CHECKS_PER_MINUTE).ok) throw new HttpError(429, 'too many requests: slow down and retry in a minute', { 'Retry-After': '30' });
    }

    const res = await handler.fetch(req, { parsedBody: body });
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(mcpHeaders(req.headers.get('origin')))) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  } catch (e) {
    if (e instanceof HttpError) return rpcError(req, e.status, e.status === 400 ? -32700 : -32000, e.message, e.headers, id);
    logError('mcp', e);
    return rpcError(req, 500, -32603, 'internal error', {}, id);
  }
}

/** No server-to-client stream (405, as the transport allows). A person who opens the URL gets the setup page. */
export function GET(req: NextRequest) {
  const no = refused(req);
  if (no) return no;
  if (req.headers.get('accept')?.includes('text/html')) return NextResponse.redirect(`${baseUrl}/guide/chat-apps`, 307);
  return rpcError(req, 405, -32000, 'method not allowed', { Allow: 'POST, OPTIONS' });
}

export function DELETE(req: NextRequest) {
  return refused(req) ?? rpcError(req, 405, -32000, 'method not allowed', { Allow: 'POST, OPTIONS' });
}
