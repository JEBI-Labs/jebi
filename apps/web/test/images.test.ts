import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import {
  decideReservation, decodeSessionHeader, encodeSessionHeader, etagMatches, goneHeaders, handleUpload, imageHeaders,
  ImageError, isAdmin, MAX_IMAGE_BYTES, newImageId, ownImageId, parseImageConfig, readBodyCapped, validateImage,
  verifyImageSession, type ImageStore, type Limits, type ReserveResult, type UploadDeps,
} from '../src/lib/images';
import { imageSessionMessage, newImageSessionFields, parseImageSessionMessage, sessionStillValid } from '../src/lib/image-session';
import { sourceRect } from '../src/app/compose/crop';
import { DEFAULT_IMAGE_ORIGINS, isJebiPicture } from '@jebi/ui';
import { JEBI_ORIGINS, normaliseIcon } from '../src/lib/cards';
import { sessionOrigins } from '../src/lib/image-deps';

const fixture = (name: string) => new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/images', name)));
const wallet = privateKeyToAccount('0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba');
const other = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const ORIGIN = 'https://www.jebi.app';
const NOW = Date.parse('2026-11-29T12:00:00.000Z');

async function session(over: Partial<{ origin: string; expiresAt: string; signer: typeof wallet; address: `0x${string}` }> = {}) {
  const f = { ...newImageSessionFields(over.origin ?? ORIGIN, over.address ?? wallet.address, NOW), ...(over.expiresAt ? { expiresAt: over.expiresAt } : {}) };
  const message = imageSessionMessage(f);
  return { message, signature: await (over.signer ?? wallet).signMessage({ message }) };
}

describe('feature flag and limits', () => {
  it('uploads default on with 10 per wallet and 500 global; JEBI_IMAGE_UPLOADS=false turns them off', () => {
    expect(parseImageConfig({})).toEqual({ uploads: true, perWalletDaily: 10, globalDaily: 500, cooldownSeconds: 3 });
    expect(parseImageConfig({ JEBI_IMAGE_UPLOADS: 'false' }).uploads).toBe(false);
    expect(parseImageConfig({ JEBI_IMAGE_UPLOADS: 'true', JEBI_IMAGE_DAILY_PER_WALLET: '2' })).toMatchObject({ uploads: true, perWalletDaily: 2 });
    expect(() => parseImageConfig({ JEBI_IMAGE_UPLOADS: 'maybe' })).toThrow();
    expect(() => parseImageConfig({ JEBI_IMAGE_DAILY_GLOBAL: '-1' })).toThrow();
  });
});

describe('still-image validation', () => {
  it('accepts JPEG (baseline and progressive), PNG and WebP (lossy, lossless, alpha) with their real dimensions', () => {
    for (const [name, mime] of [
      ['valid.jpg', 'image/jpeg'], ['progressive.jpg', 'image/jpeg'], ['valid.png', 'image/png'],
      ['valid.webp', 'image/webp'], ['lossless.webp', 'image/webp'], ['alpha.webp', 'image/webp'],
    ] as const) {
      expect(validateImage(fixture(name)), name).toEqual({ ok: true, mime, width: 200, height: 150 });
    }
  });
  it('rejects SVG, GIF, HTML named .jpg, animated WebP and animated PNG', () => {
    expect(validateImage(fixture('image.svg'))).toMatchObject({ ok: false, error: expect.stringMatching(/not a JPEG, PNG or WebP/) });
    expect(validateImage(fixture('anim.gif'))).toMatchObject({ ok: false, error: expect.stringMatching(/not a JPEG, PNG or WebP/) });
    expect(validateImage(fixture('page.jpg'))).toMatchObject({ ok: false, error: expect.stringMatching(/not a JPEG, PNG or WebP/) });
    expect(validateImage(fixture('anim.webp'))).toMatchObject({ ok: false, error: expect.stringMatching(/Animated/) });
    expect(validateImage(fixture('anim.png'))).toMatchObject({ ok: false, error: expect.stringMatching(/Animated/) });
  });
  it('rejects truncated files of every type', () => {
    for (const name of ['valid.jpg', 'progressive.jpg', 'valid.png', 'valid.webp', 'lossless.webp', 'alpha.webp']) {
      const b = fixture(name);
      for (const cut of [b.length - 1, Math.floor(b.length / 2), 30]) expect(validateImage(b.subarray(0, cut)).ok, `${name}@${cut}`).toBe(false);
    }
  });
  it('rejects polyglots: data appended after the image end, and markup hidden in metadata', () => {
    const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    for (const name of ['valid.jpg', 'valid.png', 'valid.webp']) {
      const b = fixture(name);
      const appended = new Uint8Array(b.length + html.length);
      appended.set(b);
      appended.set(html, b.length);
      expect(validateImage(appended).ok, name).toBe(false);
    }
    // A JPEG comment segment (FF FE) carrying a script, inserted right after SOI: well-formed, still refused.
    const jpg = fixture('valid.jpg');
    const text = new TextEncoder().encode('<script>alert(1)</script>');
    const com = new Uint8Array([0xff, 0xfe, 0, text.length + 2, ...text]);
    const withComment = new Uint8Array([...jpg.subarray(0, 2), ...com, ...jpg.subarray(2)]);
    expect(validateImage(withComment)).toMatchObject({ ok: false, error: expect.stringMatching(/markup/) });
    // A PNG with a flipped byte inside a chunk fails its CRC.
    const png = fixture('valid.png').slice();
    png[40] ^= 0xff;
    expect(validateImage(png).ok).toBe(false);
  });
  it('rejects empty, oversized and absurdly sized pictures', () => {
    expect(validateImage(new Uint8Array(0)).ok).toBe(false);
    expect(validateImage(new Uint8Array(MAX_IMAGE_BYTES + 1).fill(0xff))).toMatchObject({ ok: false, error: expect.stringMatching(/larger than 400 KB/) });
    expect(validateImage(fixture('tiny.png'))).toMatchObject({ ok: false, error: expect.stringMatching(/too small/) });
    // A lossy WebP whose VP8 header claims 16000×150 (no CRC in WebP): too large and too narrow.
    const webp = fixture('valid.webp').slice();
    const vp8 = 12 + 8; // first chunk body
    webp[vp8 + 6] = 16000 & 0xff;
    webp[vp8 + 7] = (16000 >> 8) & 0x3f;
    expect(validateImage(webp)).toMatchObject({ ok: false, error: expect.stringMatching(/too large/) });
  });
});

describe('image session', () => {
  it('round-trips the message and verifies an EOA signature by ecrecover', async () => {
    const s = await session();
    expect(s.message).toBe([
      'JEBI image session', '',
      `Sign to let ${ORIGIN} upload card pictures from this wallet for 24 hours. This is not a transaction and costs nothing.`, '',
      `Origin: ${ORIGIN}`, `Wallet: ${wallet.address}`, 'Expires: 2026-11-30T12:00:00.000Z', `Nonce: ${parseImageSessionMessage(s.message)!.nonce}`,
    ].join('\n'));
    expect(await verifyImageSession(s, { origins: [ORIGIN], nowMs: NOW })).toBe(wallet.address.toLowerCase());
    expect(sessionStillValid(s, wallet.address, ORIGIN, NOW)).toBe(true);
    expect(sessionStillValid(s, other.address, ORIGIN, NOW)).toBe(false);
    expect(decodeSessionHeader(encodeSessionHeader(s))).toEqual(s);
    expect(decodeSessionHeader('not base64!')).toBeNull();
  });
  it('rejects another signer, a tampered message, another origin, expiry and an over-long session', async () => {
    const reject = (s: unknown, nowMs = NOW) => expect(verifyImageSession(s, { origins: [ORIGIN], nowMs })).rejects.toMatchObject({ status: 401 });
    await reject(await session({ signer: other }));
    const s = await session();
    await reject({ ...s, message: s.message.replace('24 hours', '48 hours') });
    await reject({ ...s, message: s.message + '\nextra' });
    await reject(await session({ origin: 'https://evil.example' }));
    await reject(s, NOW + 24 * 3600_000 + 1);
    await reject(await session({ expiresAt: new Date(NOW + 30 * 24 * 3600_000).toISOString() }));
    await reject(null);
    await reject({ message: s.message, signature: '0x1234' });
  });
  it('falls back to the contract check (ERC-1271) only when ecrecover does not match', async () => {
    const contract = '0x00000000000000000000000000000000000c0de1' as const;
    const s = await session({ address: contract });
    const calls: string[] = [];
    expect(await verifyImageSession(s, { origins: [ORIGIN], nowMs: NOW, verifyContract: async (a) => { calls.push(a.address); return true; } })).toBe(contract);
    expect(calls).toHaveLength(1);
    await expect(verifyImageSession(s, { origins: [ORIGIN], nowMs: NOW, verifyContract: async () => false })).rejects.toBeInstanceOf(ImageError);
  });
});

describe('cap decision', () => {
  const limits: Limits = { perWalletDaily: 10, globalDaily: 500, cooldownSeconds: 3 };
  const now = new Date(NOW);
  const seen = { walletToday: 0, globalToday: 0, lastUploadAt: null };
  it('allows under the caps and refuses at them, with a retry time', () => {
    expect(decideReservation(seen, limits, now)).toEqual({ ok: true, usedToday: 0 });
    expect(decideReservation({ ...seen, walletToday: 10 }, limits, now)).toMatchObject({ ok: false, reason: 'wallet_cap', retryAfterSeconds: 12 * 3600 });
    expect(decideReservation({ ...seen, globalToday: 500 }, limits, now)).toMatchObject({ ok: false, reason: 'global_cap' });
    expect(decideReservation({ ...seen, lastUploadAt: new Date(NOW - 1000) }, limits, now)).toMatchObject({ ok: false, reason: 'cooldown', retryAfterSeconds: 2 });
    expect(decideReservation({ ...seen, lastUploadAt: new Date(NOW - 4000) }, limits, now).ok).toBe(true);
  });
});

/** In-memory store with the Postgres store's semantics (a lock around count + insert). */
function memoryStore(): ImageStore & { rows: Map<string, { creator: string; createdAt: Date }> } {
  const rows = new Map<string, { creator: string; createdAt: Date }>();
  let lock = Promise.resolve();
  const start = (now: Date) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return {
    rows,
    insertWithinCaps(img, limits) {
      const run = lock.then(async () => {
        await new Promise((r) => setTimeout(r, 1)); // widen any race window
        const today = [...rows.values()].filter((r) => r.createdAt.getTime() >= start(img.now));
        const mine = [...rows.values()].filter((r) => r.creator === img.creator).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        const d: ReserveResult = decideReservation({ walletToday: today.filter((r) => r.creator === img.creator).length, globalToday: today.length, lastUploadAt: mine[0]?.createdAt ?? null }, limits, img.now);
        if (d.ok) rows.set(img.id, { creator: img.creator, createdAt: img.now });
        return d;
      });
      lock = run.then(() => undefined, () => undefined);
      return run;
    },
    async usage(creator, now) {
      const today = [...rows.values()].filter((r) => r.createdAt.getTime() >= start(now));
      return { wallet: today.filter((r) => r.creator === creator).length, global: today.length };
    },
    async prune() { return 0; },
  };
}

let seq = 0;
function deps(store: ImageStore, over: Partial<UploadDeps> = {}): UploadDeps {
  return {
    config: { uploads: true, perWalletDaily: 10, globalDaily: 500, cooldownSeconds: 0 },
    store,
    session: { origins: [ORIGIN] },
    now: () => new Date(NOW),
    newId: () => `img${String(++seq).padStart(13, '0')}`,
    imageUrl: (id) => `${ORIGIN}/api/images/${id}`,
    ...over,
  };
}

describe('upload flow', () => {
  it('stores a valid picture with the sniffed type and reports what is left', async () => {
    const store = memoryStore();
    const out = await handleUpload(await session(), fixture('valid.webp'), deps(store));
    expect(out).toMatchObject({ url: `${ORIGIN}/api/images/${out.id}`, mime: 'image/webp', width: 200, height: 150, perWallet: 10, remaining: 9 });
    expect(store.rows.get(out.id)?.creator).toBe(wallet.address.toLowerCase());
  });
  it('a bad session or a bad file never reaches the store; uploads off is a 404', async () => {
    const store = memoryStore();
    await expect(handleUpload(await session({ signer: other }), fixture('valid.png'), deps(store))).rejects.toMatchObject({ status: 401 });
    await expect(handleUpload(await session(), fixture('image.svg'), deps(store))).rejects.toMatchObject({ status: 415 });
    await expect(handleUpload(await session(), fixture('anim.webp'), deps(store))).rejects.toMatchObject({ status: 415 });
    await expect(handleUpload(await session(), fixture('valid.png'), deps(store, { config: { uploads: false, perWalletDaily: 10, globalDaily: 500, cooldownSeconds: 0 } }))).rejects.toMatchObject({ status: 404, code: 'disabled' });
    expect(store.rows.size).toBe(0);
  });
  it('parallel uploads never exceed the per-wallet cap (in-memory store; the Postgres proof is images-db.test.ts)', async () => {
    const store = memoryStore();
    const s = await session();
    const d = deps(store);
    const results = await Promise.allSettled(Array.from({ length: 25 }, () => handleUpload(s, fixture('valid.jpg'), d)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    expect(results.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason.code === 'wallet_cap')).toBe(true);
  });
  it('reads a body only up to the limit', async () => {
    const stream = (n: number, chunk = 64 * 1024) => new ReadableStream<Uint8Array>({
      start(c) { for (let i = 0; i < n; i += chunk) c.enqueue(new Uint8Array(Math.min(chunk, n - i))); c.close(); },
    });
    expect((await readBodyCapped(stream(MAX_IMAGE_BYTES))).length).toBe(MAX_IMAGE_BYTES);
    await expect(readBodyCapped(stream(MAX_IMAGE_BYTES + 1))).rejects.toMatchObject({ status: 413 });
  });
});

describe('serving, takedown and plumbing helpers', () => {
  it('image headers: sniffed type, immutable cache, ETag, open CORS, nosniff, inline, default-src none', () => {
    expect(imageHeaders({ id: 'Ab3dEf6hIj9kLm2n', mime: 'image/webp', size: 1234 })).toEqual({
      'Content-Type': 'image/webp', 'Content-Length': '1234', 'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: '"Ab3dEf6hIj9kLm2n"', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'", 'Content-Disposition': 'inline',
    });
    expect(etagMatches('"Ab3dEf6hIj9kLm2n"', 'Ab3dEf6hIj9kLm2n')).toBe(true);
    expect(etagMatches('W/"x", "Ab3dEf6hIj9kLm2n"', 'Ab3dEf6hIj9kLm2n')).toBe(true);
    expect(etagMatches('"other"', 'Ab3dEf6hIj9kLm2n')).toBe(false);
  });
  it('a taken-down picture answers with a neutral non-image, uncached, so cards fall back', () => {
    expect(goneHeaders()).toMatchObject({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  });
  it('takedown needs the admin token (constant-time compare, off when unset or short)', () => {
    const token = 'a'.repeat(32);
    expect(isAdmin(`Bearer ${token}`, token)).toBe(true);
    expect(isAdmin(`Bearer ${token}x`, token)).toBe(false);
    expect(isAdmin(token, token)).toBe(false);
    expect(isAdmin(`Bearer ${token}`, undefined)).toBe(false);
    expect(isAdmin('Bearer short', 'short')).toBe(false);
  });
  it('ids are 16 url-safe random characters', () => {
    const ids = new Set(Array.from({ length: 200 }, newImageId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{16}$/);
  });
  it('card creation recognises only its own origin’s upload URLs (presets pass as they are)', () => {
    expect(ownImageId('https://www.jebi.app/api/images/Ab3dEf6hIj9kLm2n', 'https://www.jebi.app')).toBe('Ab3dEf6hIj9kLm2n');
    expect(ownImageId('https://jebi.app/api/images/Ab3dEf6hIj9kLm2n', 'https://www.jebi.app')).toBeNull();
    expect(ownImageId('https://www.jebi.app/api/images/Ab3dEf6hIj9kLm2n?x', 'https://www.jebi.app')).toBeNull();
    expect(ownImageId('https://www.jebi.app/img/cards/tip.jpg', 'https://www.jebi.app')).toBeNull();
  });
  it('every JEBI host is accepted the same way: jebi.app, www, the api alias and the Render service', () => {
    expect([...JEBI_ORIGINS].sort()).toEqual([...DEFAULT_IMAGE_ORIGINS].sort());
    for (const origin of ['https://jebi.app', 'https://www.jebi.app', 'https://api.jebi.app', 'https://jebi-app.onrender.com']) {
      // A card picture on any of them is a JEBI picture to the renderer…
      expect(isJebiPicture(`${origin}/api/images/Ab3dEf6hIj9kLm2n`)).toBe(true);
      expect(isJebiPicture(`${origin}/img/cards/tip.jpg`)).toBe(true);
      // …and accepted at publish, stored on the site's own origin, where the upload check applies.
      expect(normaliseIcon(`${origin}/api/images/Ab3dEf6hIj9kLm2n`, 'https://jebi.app')).toBe('https://jebi.app/api/images/Ab3dEf6hIj9kLm2n');
      expect(ownImageId(normaliseIcon(`${origin}/api/images/Ab3dEf6hIj9kLm2n`, 'https://jebi.app'), 'https://jebi.app')).toBe('Ab3dEf6hIj9kLm2n');
    }
    expect(isJebiPicture('https://evil-jebi.app/img/cards/tip.jpg')).toBe(false);
    expect(normaliseIcon('https://jebi.app.evil.test/img/cards/tip.jpg', 'https://jebi.app')).toBeNull();
    // An image session may name the configured site or the request's own host (an alias serving the page).
    expect(sessionOrigins('https://api.jebi.app')).toContain('https://api.jebi.app');
  });
  it('the browser crop maps zoom and position to a 4:3 source window inside the picture', () => {
    expect(sourceRect({ width: 4000, height: 3000 }, { zoom: 1, x: 0.5, y: 0.5 })).toEqual({ sx: 0, sy: 0, sw: 4000, sh: 3000 });
    expect(sourceRect({ width: 3000, height: 3000 }, { zoom: 1, x: 0.5, y: 0 })).toEqual({ sx: 0, sy: 0, sw: 3000, sh: 2250 });
    expect(sourceRect({ width: 3000, height: 3000 }, { zoom: 1, x: 0.5, y: 1 })).toMatchObject({ sy: 750 });
    expect(sourceRect({ width: 4000, height: 3000 }, { zoom: 2, x: 1, y: 1 })).toEqual({ sx: 2000, sy: 1500, sw: 2000, sh: 1500 });
    expect(sourceRect({ width: 4000, height: 3000 }, { zoom: 9, x: 2, y: -1 })).toMatchObject({ sw: 4000 / 3, sy: 0 });
  });
});
