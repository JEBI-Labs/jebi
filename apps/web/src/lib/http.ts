/**
 * Route-handler plumbing shared by every API route: JSON replies with the CORS and security headers,
 * capped body reads (hard request-size limit), client IP, rate limiting and generic 500s with
 * server-side logging (web audit O-1, O-2).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { CORS_HEADERS, NO_STORE } from './cors';
import { CONFIG } from './server-config';
import { limiter } from './rate-limit';
import { logError } from './log';

export class HttpError extends Error {
  constructor(public status: number, message: string, public headers: Record<string, string> = {}) { super(message); }
}

export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { ...(status >= 400 || extra['Cache-Control'] ? NO_STORE : CORS_HEADERS), ...extra } });

export const fail = (error: string, status = 400, extra: Record<string, string> = {}) => json({ error }, status, extra);

export function options() {
  return new NextResponse(null, { headers: CORS_HEADERS });
}

/** The caller's IP: Cloudflare's header, then the first X-Forwarded-For hop (Render), else "local". */
export function clientIp(req: Request): string {
  const cf = req.headers.get('cf-connecting-ip')?.trim();
  if (cf) return cf.slice(0, 64);
  const xff = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return xff ? xff.slice(0, 64) : 'local';
}

/** The network an IP belongs to, for daily limits: an IPv4 address, or the /64 of an IPv6 one. */
export function ipBucket(ip: string): string {
  if (!ip.includes(':')) return ip;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  const [head, tail] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/**
 * Applies the per-IP (and, with `account`, per-account) limits for `name`. Throws HttpError(429).
 * `kind`: 'write' (POST endpoints) or 'read' (RPC-backed GETs).
 */
export function rateLimit(req: Request, name: string, kind: 'write' | 'read', account?: string | null): void {
  const rl = CONFIG.rateLimits;
  if (!rl.enabled) return;
  const ip = limiter.hit(`${name}:ip:${clientIp(req)}`, kind === 'write' ? rl.writePerMinute : rl.readPerMinute);
  if (!ip.ok) throw new HttpError(429, 'too many requests: slow down and retry in a minute', { 'Retry-After': String(ip.retryAfter) });
  if (account) {
    const a = limiter.hit(`${name}:acct:${account.toLowerCase()}`, rl.accountPerMinute);
    if (!a.ok) throw new HttpError(429, 'too many requests for this wallet: retry in a minute', { 'Retry-After': String(a.retryAfter) });
  }
}

/** Reads the body as JSON with a hard size cap (default JEBI_MAX_BODY_BYTES). Throws HttpError 400/413. */
export async function readJson<T = unknown>(req: NextRequest | Request, cap = CONFIG.maxBodyBytes): Promise<T> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > cap) throw new HttpError(413, `request body larger than ${cap} bytes`);
  const reader = req.body?.getReader();
  if (!reader) throw new HttpError(400, 'invalid json body');
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, `request body larger than ${cap} bytes`);
    }
    parts.push(value);
  }
  const buf = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { buf.set(p, o); o += p.length; }
  try {
    return JSON.parse(new TextDecoder().decode(buf)) as T;
  } catch {
    throw new HttpError(400, 'invalid json body');
  }
}

/** Turns any thrown value into a reply: HttpError as is, anything else a logged generic 500. */
export function errorReply(e: unknown, where: string) {
  if (e instanceof HttpError) return fail(e.message, e.status, e.headers);
  logError(where, e);
  return fail('internal error', 500);
}
