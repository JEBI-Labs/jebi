/**
 * The wallet "image session" (docs/images.md). There are no accounts: a creator proves the wallet
 * once with an EIP-191 personal_sign over this fixed, human-readable message, and the message plus
 * signature go with every generate request for the next 24 hours. Shared by the browser (to build
 * the message) and the server (to parse and check it); no server-only imports here.
 */
import { getAddress, isAddress } from 'viem';

export const IMAGE_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
/** Clock skew tolerated on the expiry (a session cannot claim to last longer than TTL + this). */
export const IMAGE_SESSION_SKEW_MS = 5 * 60 * 1000;
const NONCE_RE = /^[0-9a-f]{32}$/;
const MAX_MESSAGE = 600;

export interface ImageSessionFields {
  origin: string;
  address: `0x${string}`;
  /** Expiry as an ISO-8601 UTC timestamp (what the user reads). */
  expiresAt: string;
  /** 16 random bytes, lowercase hex. */
  nonce: string;
}

export interface ImageSession {
  message: string;
  signature: `0x${string}`;
}

/** The exact text the wallet shows. Changing it invalidates every open session (by design). */
export function imageSessionMessage(f: ImageSessionFields): string {
  return [
    'JEBI image session',
    '',
    `Sign to let ${f.origin} upload card pictures from this wallet for 24 hours. This is not a transaction and costs nothing.`,
    '',
    `Origin: ${f.origin}`,
    `Wallet: ${getAddress(f.address)}`,
    `Expires: ${f.expiresAt}`,
    `Nonce: ${f.nonce}`,
  ].join('\n');
}

/** A fresh session's fields for `address` at `origin`, expiring in 24 hours. */
export function newImageSessionFields(origin: string, address: `0x${string}`, nowMs = Date.now()): ImageSessionFields {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  const nonce = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { origin, address: getAddress(address), expiresAt: new Date(nowMs + IMAGE_SESSION_TTL_MS).toISOString(), nonce };
}

/**
 * Strict parse: the message must be byte-for-byte what imageSessionMessage() produces for the
 * fields it carries, so nothing can be smuggled into the text the wallet shows. Null otherwise.
 */
export function parseImageSessionMessage(message: unknown): ImageSessionFields | null {
  if (typeof message !== 'string' || message.length > MAX_MESSAGE) return null;
  const m = /^Origin: (\S+)$\n^Wallet: (0x[0-9a-fA-F]{40})$\n^Expires: (\S+)$\n^Nonce: (\S+)$/m.exec(message);
  if (!m) return null;
  const [, origin, address, expiresAt, nonce] = m;
  if (!isAddress(address) || !NONCE_RE.test(nonce)) return null;
  let canonicalOrigin: string;
  try {
    const u = new URL(origin);
    if (u.origin !== origin || (u.protocol !== 'https:' && u.protocol !== 'http:')) return null;
    canonicalOrigin = u.origin;
  } catch {
    return null;
  }
  const t = Date.parse(expiresAt);
  if (!Number.isFinite(t) || new Date(t).toISOString() !== expiresAt) return null;
  const fields = { origin: canonicalOrigin, address: getAddress(address), expiresAt, nonce };
  return imageSessionMessage(fields) === message ? fields : null;
}

/** Storage key for a wallet's session in the browser (per-viewer convenience only). */
export const imageSessionKey = (address: string) => `jebi.imageSession.${address.toLowerCase()}`;

/** True while a stored session is still usable for `address` at `origin` (with a minute to spare). */
export function sessionStillValid(s: ImageSession | null, address: string, origin: string, nowMs = Date.now()): boolean {
  const f = s ? parseImageSessionMessage(s.message) : null;
  return !!f && f.address.toLowerCase() === address.toLowerCase() && f.origin === origin && Date.parse(f.expiresAt) - 60_000 > nowMs;
}
