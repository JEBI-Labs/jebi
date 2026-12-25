import { NextRequest, NextResponse } from 'next/server';
import { ImageError, MAX_IMAGE_BYTES, SESSION_HEADER, decodeSessionHeader, handleUpload, readBodyCapped } from '@/lib/images';
import { uploadDeps } from '@/lib/image-deps';
import { HttpError, rateLimit } from '@/lib/http';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function errorResponse(e: ImageError) {
  const headers: Record<string, string> = { ...NO_STORE };
  if (typeof e.extra.retryAfter === 'number') headers['Retry-After'] = String(e.extra.retryAfter);
  return NextResponse.json({ error: e.message, code: e.code, ...e.extra }, { status: e.status, headers });
}

/**
 * POST /api/images — upload a card picture.
 * Body: the raw image bytes (JPEG, PNG or WebP, ≤ 400 KB; the type is sniffed, Content-Type ignored).
 * Header `X-Jebi-Image-Session`: base64url(JSON { message, signature }) — the wallet image session.
 * → 200 { id, url, mime, size, width, height, perWallet, remaining }
 * → 4xx { error, code, retryAfter?, perWallet?, remaining? }. Same-origin only (no CORS).
 */
export async function POST(req: NextRequest) {
  try {
    const deps = uploadDeps(req.nextUrl.origin);
    if (!deps.config.uploads) throw new ImageError(404, 'disabled', 'Uploads are off on this server. Pick a preset.');
    // Before the session check, which asks the RPC when the signer may be a contract wallet.
    rateLimit(req, 'images', 'write');
    // Refuse a declared oversize body before reading any of it; the read itself is capped too.
    const declared = Number(req.headers.get('content-length') ?? '');
    if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) throw new ImageError(413, 'too_large', `The picture is larger than ${MAX_IMAGE_BYTES / 1024} KB.`);
    const session = decodeSessionHeader(req.headers.get(SESSION_HEADER));
    if (!session) throw new ImageError(401, 'session', 'Sign the image session with your wallet first.');
    const bytes = await readBodyCapped(req.body);
    return NextResponse.json(await handleUpload(session, bytes, deps), { headers: NO_STORE });
  } catch (e) {
    if (e instanceof ImageError) return errorResponse(e);
    if (e instanceof HttpError) return NextResponse.json({ error: e.message, code: 'rate_limited' }, { status: e.status, headers: { ...NO_STORE, ...e.headers } });
    console.error('[images] upload failed', e instanceof Error ? e.name : 'unknown');
    return NextResponse.json({ error: 'The picture could not be saved. Try again.', code: 'failed' }, { status: 500, headers: NO_STORE });
  }
}
