/**
 * Card pictures: the house presets and creator uploads, and the image server (docs/images.md).
 *
 * Pure logic, side effects injected (image-store.ts is the Postgres store, image-deps.ts wires it):
 * the feature flag and limits, the wallet session check, strict still-image validation (magic
 * number + container walk, dimensions), the upload flow that checks the caps and inserts the row
 * in ONE locked transaction, and the serving headers. No client-supplied type is ever trusted.
 */
import { getAddress, recoverMessageAddress } from 'viem';
import { IMAGE_SESSION_SKEW_MS, IMAGE_SESSION_TTL_MS, parseImageSessionMessage, type ImageSession } from './image-session';

// ---- configuration ---------------------------------------------------------------------------

export interface ImageConfig {
  /** JEBI_IMAGE_UPLOADS (default on). Off hides upload; the presets stay. */
  uploads: boolean;
  perWalletDaily: number;
  globalDaily: number;
  /** Minimum seconds between two uploads from one wallet. */
  cooldownSeconds: number;
}

function intEnv(env: Record<string, string | undefined>, name: string, def: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer between ${min} and ${max}`);
  return n;
}

/** Throws on malformed values (fail closed at boot). */
export function parseImageConfig(env: Record<string, string | undefined>): ImageConfig {
  const flag = (env.JEBI_IMAGE_UPLOADS ?? '').trim().toLowerCase();
  if (flag && !['true', 'false', '1', '0', 'on', 'off'].includes(flag)) throw new Error('JEBI_IMAGE_UPLOADS must be true or false');
  return {
    uploads: !['false', '0', 'off'].includes(flag),
    perWalletDaily: intEnv(env, 'JEBI_IMAGE_DAILY_PER_WALLET', 10, 0, 1000),
    globalDaily: intEnv(env, 'JEBI_IMAGE_DAILY_GLOBAL', 500, 0, 100_000),
    cooldownSeconds: intEnv(env, 'JEBI_IMAGE_COOLDOWN_SECONDS', 3, 0, 3600),
  };
}

// ---- errors ----------------------------------------------------------------------------------

export class ImageError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

// ---- session -------------------------------------------------------------------------------

export interface SessionDeps {
  /** Origins a session may name (the site's base URL origin and the request's own origin). */
  origins: string[];
  nowMs: number;
  /** Contract wallets (ERC-1271 / 6492): called only when ecrecover does not give the address. */
  verifyContract?: (args: { address: `0x${string}`; message: string; signature: `0x${string}` }) => Promise<boolean>;
}

/** Checks the session and returns the lowercase wallet address it proves. */
export async function verifyImageSession(session: unknown, deps: SessionDeps): Promise<`0x${string}`> {
  const bad = (msg: string) => new ImageError(401, 'session', msg);
  const s = session as Partial<ImageSession> | null;
  if (!s || typeof s !== 'object' || typeof s.message !== 'string' || typeof s.signature !== 'string') throw bad('Sign the image session with your wallet first.');
  if (!/^0x[0-9a-fA-F]{130,}$/.test(s.signature) || s.signature.length > 20_000) throw bad('The session signature is malformed. Sign again.');
  const f = parseImageSessionMessage(s.message);
  if (!f) throw bad('The session message is not a JEBI image session. Sign again.');
  if (!deps.origins.includes(f.origin)) throw bad('This session was signed for another site. Sign again here.');
  const exp = Date.parse(f.expiresAt);
  if (exp <= deps.nowMs) throw bad('Your image session expired. Sign again to continue.');
  if (exp > deps.nowMs + IMAGE_SESSION_TTL_MS + IMAGE_SESSION_SKEW_MS) throw bad('The session lasts longer than 24 hours. Sign again.');
  const signature = s.signature as `0x${string}`;
  let ok = false;
  if (signature.length === 132) {
    try {
      ok = getAddress(await recoverMessageAddress({ message: s.message, signature })) === f.address;
    } catch {
      ok = false;
    }
  }
  if (!ok && deps.verifyContract) {
    try {
      ok = await deps.verifyContract({ address: f.address, message: s.message, signature });
    } catch {
      ok = false;
    }
  }
  if (!ok) throw bad('The session signature does not match the wallet. Sign again.');
  return f.address.toLowerCase() as `0x${string}`;
}

/** The session travels in one header (base64url of its JSON), because the body is the image. */
export const SESSION_HEADER = 'x-jebi-image-session';

export function decodeSessionHeader(value: string | null): unknown {
  if (!value || value.length > 4000 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}

export function encodeSessionHeader(s: ImageSession): string {
  const bytes = new TextEncoder().encode(JSON.stringify(s));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---- caps ------------------------------------------------------------------------------------

export interface Limits {
  perWalletDaily: number;
  globalDaily: number;
  cooldownSeconds: number;
}

export type ReserveResult =
  | { ok: true; usedToday: number }
  | { ok: false; reason: 'wallet_cap' | 'global_cap' | 'cooldown'; retryAfterSeconds: number; usedToday: number };

/** Start of the UTC day `now` falls in: the caps reset at 00:00 UTC. */
export function dayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function secondsToReset(now: Date): number {
  return Math.max(1, Math.ceil((dayStart(now).getTime() + 86_400_000 - now.getTime()) / 1000));
}

/** The decision, given what the store saw inside its lock. Pure: every store makes the same call. */
export function decideReservation(
  seen: { walletToday: number; globalToday: number; lastUploadAt: Date | null },
  limits: Limits,
  now: Date,
): ReserveResult {
  const usedToday = seen.walletToday;
  if (seen.walletToday >= limits.perWalletDaily) return { ok: false, reason: 'wallet_cap', retryAfterSeconds: secondsToReset(now), usedToday };
  if (seen.globalToday >= limits.globalDaily) return { ok: false, reason: 'global_cap', retryAfterSeconds: secondsToReset(now), usedToday };
  if (seen.lastUploadAt) {
    const wait = Math.ceil((seen.lastUploadAt.getTime() + limits.cooldownSeconds * 1000 - now.getTime()) / 1000);
    if (wait > 0) return { ok: false, reason: 'cooldown', retryAfterSeconds: wait, usedToday };
  }
  return { ok: true, usedToday };
}

export interface StoredImage {
  id: string;
  creator: string;
  mime: ImageMime;
  bytes: Uint8Array;
  width: number;
  height: number;
  now: Date;
}

export interface ImageStore {
  /**
   * Atomically: check the caps for `image.creator` at `image.now` and, only if they allow it,
   * insert the image. Concurrent calls must never let the counts exceed the caps.
   */
  insertWithinCaps(image: StoredImage, limits: Limits): Promise<ReserveResult>;
  /** Uploads today (taken-down ones still count): this wallet's, and everyone's. */
  usage(creator: string | null, now: Date): Promise<{ wallet: number; global: number }>;
  /** Deletes unused, never-published uploads older than `before`. */
  prune(before: Date): Promise<number>;
}

// ---- validation ------------------------------------------------------------------------------

/** The most the server reads, stores or serves for one picture. */
export const MAX_IMAGE_BYTES = 400 * 1024;
export const MIN_SIDE = 64;
export const MAX_SIDE = 4096;
export const IMAGE_MIMES = ['image/webp', 'image/jpeg', 'image/png'] as const;
export type ImageMime = (typeof IMAGE_MIMES)[number];

export type Validated = { ok: true; mime: ImageMime; width: number; height: number } | { ok: false; error: string };

const fail = (error: string): Validated => ({ ok: false, error });
const NOT_IMAGE = 'This is not a JPEG, PNG or WebP picture.';
const BROKEN = 'The picture file is damaged or incomplete.';
const ANIMATED = 'Animated pictures are not supported. Use a still image.';
const TRAILING = 'The picture has extra data after its end.';

/** Markup that has no business inside a picture (polyglots: HTML/SVG/script hidden in metadata). */
const MARKUP = /<(script|html|svg|body|iframe|object|embed|\?xml|!doctype|meta[\s>]|style[\s>])/i;

function latin1(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
}

let CRC_TABLE: Uint32Array | null = null;
function crc32(b: Uint8Array, start: number, end: number): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** PNG: signature, IHDR first, every chunk's length and CRC, no APNG chunks, IEND last with nothing after. */
function validatePng(b: Uint8Array): Validated {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 8 || !sig.every((v, i) => b[i] === v)) return fail(NOT_IMAGE);
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  let i = 8;
  let width = 0;
  let height = 0;
  let first = true;
  let sawData = false;
  while (i + 12 <= b.length) {
    const len = u32(i);
    const type = latin1(b.subarray(i + 4, i + 8));
    if (len > b.length || i + 12 + len > b.length) return fail(BROKEN);
    if (!/^[A-Za-z]{4}$/.test(type)) return fail(BROKEN);
    if (crc32(b, i + 4, i + 8 + len) !== u32(i + 8 + len)) return fail(BROKEN);
    if (first) {
      if (type !== 'IHDR' || len !== 13) return fail(BROKEN);
      width = u32(i + 8);
      height = u32(i + 12);
      first = false;
    }
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') return fail(ANIMATED);
    if (type === 'IDAT') sawData = true;
    i += 12 + len;
    if (type === 'IEND') {
      if (i !== b.length) return fail(TRAILING);
      if (!sawData) return fail(BROKEN);
      return { ok: true, mime: 'image/png', width, height };
    }
  }
  return fail(BROKEN);
}

/** JPEG: SOI, well-formed segments up to the first scan, exactly one frame header, EOI last with nothing after. */
function validateJpeg(b: Uint8Array): Validated {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return fail(NOT_IMAGE);
  let i = 2;
  let width = 0;
  let height = 0;
  let frames = 0;
  for (;;) {
    if (i + 4 > b.length || b[i] !== 0xff) return fail(BROKEN);
    while (i < b.length && b[i] === 0xff) i++; // fill bytes
    const marker = b[i];
    i++;
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) return fail(BROKEN);
    if (i + 2 > b.length) return fail(BROKEN);
    const len = (b[i] << 8) | b[i + 1];
    if (len < 2 || i + len > b.length) return fail(BROKEN);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (len < 8) return fail(BROKEN);
      height = (b[i + 3] << 8) | b[i + 4];
      width = (b[i + 5] << 8) | b[i + 6];
      frames++;
    }
    i += len;
    if (marker === 0xda) break; // start of scan: entropy-coded data follows
  }
  if (frames !== 1) return fail(BROKEN);
  let end = b.length;
  while (end > i && b[end - 1] === 0x00) end--; // tolerate zero padding only
  if (end < i + 2 || b[end - 2] !== 0xff || b[end - 1] !== 0xd9) return fail(BROKEN);
  // In scan data 0xFF is always stuffed (FF 00) or a marker; an earlier EOI means data was appended.
  for (let k = i; k < end - 2; k++) if (b[k] === 0xff && b[k + 1] === 0xd9) return fail(TRAILING);
  return { ok: true, mime: 'image/jpeg', width, height };
}

/** WebP: RIFF size matches the file, known chunks only, no animation, one image bitstream. */
function validateWebp(b: Uint8Array): Validated {
  if (b.length < 20 || latin1(b.subarray(0, 4)) !== 'RIFF' || latin1(b.subarray(8, 12)) !== 'WEBP') return fail(NOT_IMAGE);
  const u32le = (i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
  const total = u32le(4) + 8;
  if (total > b.length) return fail(BROKEN);
  if (total < b.length) return fail(TRAILING);
  let i = 12;
  let width = 0;
  let height = 0;
  let first: string | null = null;
  let frames = 0;
  while (i < total) {
    if (i + 8 > total) return fail(BROKEN);
    const type = latin1(b.subarray(i, i + 4));
    const len = u32le(i + 4);
    const body = i + 8;
    if (len > total || body + len > total) return fail(BROKEN);
    if (!first) first = type;
    if (type === 'ANIM' || type === 'ANMF') return fail(ANIMATED);
    if (type === 'VP8X') {
      if (first !== 'VP8X' || len < 10) return fail(BROKEN);
      if (b[body] & 0x02) return fail(ANIMATED);
      width = 1 + (b[body + 4] | (b[body + 5] << 8) | (b[body + 6] << 16));
      height = 1 + (b[body + 7] | (b[body + 8] << 8) | (b[body + 9] << 16));
    } else if (type === 'VP8 ') {
      if (len < 10 || b[body + 3] !== 0x9d || b[body + 4] !== 0x01 || b[body + 5] !== 0x2a) return fail(BROKEN);
      if (first === 'VP8 ') {
        width = (b[body + 6] | (b[body + 7] << 8)) & 0x3fff;
        height = (b[body + 8] | (b[body + 9] << 8)) & 0x3fff;
      }
      frames++;
    } else if (type === 'VP8L') {
      if (len < 5 || b[body] !== 0x2f) return fail(BROKEN);
      if (first === 'VP8L') {
        const bits = u32le(body + 1);
        width = (bits & 0x3fff) + 1;
        height = ((bits >>> 14) & 0x3fff) + 1;
      }
      frames++;
    } else if (!['ALPH', 'ICCP', 'EXIF', 'XMP '].includes(type) || first === type) {
      return fail(BROKEN);
    }
    i = body + len + (len & 1);
  }
  if (frames !== 1 || i !== total) return fail(BROKEN);
  return { ok: true, mime: 'image/webp', width, height };
}

/**
 * Accepts only complete still JPEG, PNG or WebP files with sane dimensions: the type comes from the
 * magic number and a walk of the container (never from the name or the client's Content-Type);
 * animation, trailing data and embedded markup are refused. Pixel data itself is not decoded.
 */
export function validateImage(b: Uint8Array): Validated {
  if (b.length === 0) return fail('The file is empty.');
  if (b.length > MAX_IMAGE_BYTES) return fail(`The picture is larger than ${MAX_IMAGE_BYTES / 1024} KB.`);
  let v: Validated;
  if (b[0] === 0x89) v = validatePng(b);
  else if (b[0] === 0xff) v = validateJpeg(b);
  else if (b[0] === 0x52) v = validateWebp(b);
  else v = fail(NOT_IMAGE);
  if (!v.ok) return v;
  if (MARKUP.test(latin1(b))) return fail('The picture carries embedded markup. Save it again as a plain image.');
  const { width, height } = v;
  if (width < MIN_SIDE || height < MIN_SIDE) return fail(`The picture is too small (at least ${MIN_SIDE} pixels on each side).`);
  if (width > MAX_SIDE || height > MAX_SIDE) return fail(`The picture is too large (at most ${MAX_SIDE} pixels on each side).`);
  if (width / height > 4 || height / width > 4) return fail('The picture is too narrow or too tall.');
  return v;
}

// ---- the upload flow -------------------------------------------------------------------------

export interface UploadDeps {
  config: ImageConfig;
  store: ImageStore;
  session: Omit<SessionDeps, 'nowMs'>;
  now: () => Date;
  newId: () => string;
  imageUrl: (id: string) => string;
  pruneAfterMs?: number;
}

export interface UploadResponse {
  id: string;
  url: string;
  mime: ImageMime;
  size: number;
  width: number;
  height: number;
  perWallet: number;
  remaining: number;
}

const CAP_MESSAGES: Record<string, string> = {
  wallet_cap: 'You have uploaded all your pictures for today. More tomorrow (00:00 UTC).',
  global_cap: 'Today’s uploads are used up across JEBI. Try again tomorrow, or pick a preset.',
  cooldown: 'One moment before the next upload.',
};

export const PRUNE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/** Random url-safe id: 12 bytes → 16 characters. Unguessable, so unpublished uploads are not listable. */
export function newImageId(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Session first (cheap, no bytes trusted yet), then the bytes, then the caps + insert in one lock. */
export async function handleUpload(session: unknown, bytes: Uint8Array, deps: UploadDeps): Promise<UploadResponse> {
  if (!deps.config.uploads) throw new ImageError(404, 'disabled', 'Uploads are off on this server. Pick a preset.');
  const creator = await verifyImageSession(session, { ...deps.session, nowMs: deps.now().getTime() });
  const v = validateImage(bytes);
  if (!v.ok) throw new ImageError(v.error.includes('larger than') ? 413 : 415, 'invalid', v.error);
  const id = deps.newId();
  const now = deps.now();
  const { config } = deps;
  const r = await deps.store.insertWithinCaps({ id, creator, mime: v.mime, bytes, width: v.width, height: v.height, now }, config);
  if (!r.ok) {
    throw new ImageError(429, r.reason, CAP_MESSAGES[r.reason], {
      retryAfter: r.retryAfterSeconds,
      perWallet: config.perWalletDaily,
      remaining: Math.max(0, config.perWalletDaily - r.usedToday),
    });
  }
  void deps.store.prune(new Date(now.getTime() - (deps.pruneAfterMs ?? PRUNE_AFTER_MS))).catch(() => {});
  return {
    id,
    url: deps.imageUrl(id),
    mime: v.mime,
    size: bytes.length,
    width: v.width,
    height: v.height,
    perWallet: config.perWalletDaily,
    remaining: Math.max(0, config.perWalletDaily - r.usedToday - 1),
  };
}

/** Reads a request body with a hard cap: stops (and fails) as soon as more than `cap` bytes arrive. */
export async function readBodyCapped(body: ReadableStream<Uint8Array> | null, cap = MAX_IMAGE_BYTES): Promise<Uint8Array> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      await reader.cancel().catch(() => {});
      throw new ImageError(413, 'too_large', `The picture is larger than ${cap / 1024} KB.`);
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---- card plumbing and serving ----------------------------------------------------------------

/** The id when `icon` is `{base origin}/api/images/{id}` (the site's own origin only). */
export function ownImageId(icon: unknown, baseUrl: string): string | null {
  if (typeof icon !== 'string') return null;
  try {
    const u = new URL(icon);
    if (u.origin !== new URL(baseUrl).origin || u.search || u.hash || u.username || u.password) return null;
    const m = /^\/api\/images\/([A-Za-z0-9_-]{16,32})$/.exec(u.pathname);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/** Headers for serving a stored picture: sniffed type, immutable, ETag, open CORS, nosniff, no active content. */
export function imageHeaders(row: { id: string; mime: string; size: number }): Record<string, string> {
  return {
    'Content-Type': row.mime,
    'Content-Length': String(row.size),
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: `"${row.id}"`,
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
    'Content-Disposition': 'inline',
  };
}

/**
 * A taken-down or unknown picture: a neutral plain-text body with an error status, so a card's
 * <img> fails over to its call-type photograph and the extension's fetch falls back too.
 */
export function goneHeaders(): Record<string, string> {
  return {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  };
}

export function etagMatches(ifNoneMatch: string | null, id: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(',').map((t) => t.trim().replace(/^W\//, '')).some((t) => t === `"${id}"` || t === '*');
}

/** Constant-time check of `Authorization: Bearer <JEBI_ADMIN_TOKEN>`. False when no token (or a short one) is configured. */
export function isAdmin(authorization: string | null, token: string | undefined): boolean {
  if (!token || token.length < 16 || !authorization) return false;
  const m = /^Bearer\s+(.+)$/.exec(authorization.trim());
  if (!m) return false;
  const a = new TextEncoder().encode(m[1]);
  const b = new TextEncoder().encode(token);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
