import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { IMAGE_ID_RE } from '@jebi/ui/src/picture';
import { MAX_IMAGE_BYTES, etagMatches, goneHeaders, imageHeaders, isAdmin } from '@/lib/images';
import { takeDown } from '@/lib/image-store';

export const dynamic = 'force-dynamic';

const missing = (status: 404 | 410) =>
  new Response(status === 410 ? 'This picture was removed.' : 'Not found.', { status, headers: goneHeaders() });

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Max-Age': '86400' } });
}

/**
 * GET /api/images/{id} — the stored picture. Content-Type is the type sniffed at upload; immutable,
 * ETag, open CORS (the extension fetches it), nosniff, `default-src 'none'`. A taken-down picture is
 * 410 with a neutral text body, so cards fall back to their call-type photograph.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!IMAGE_ID_RE.test(id)) return missing(404);
  const revalidating = etagMatches(req.headers.get('if-none-match'), id);
  const row = await prisma.uploadedImage.findUnique({
    where: { id },
    select: { id: true, mime: true, size: true, removedAt: true, ...(revalidating ? {} : { bytes: true }) },
  });
  if (!row) return missing(404);
  if (row.removedAt) return missing(410);
  if (revalidating) {
    const h = imageHeaders({ id, mime: row.mime, size: row.size });
    delete h['Content-Length'];
    return new Response(null, { status: 304, headers: h });
  }
  const bytes = (row as { bytes?: Uint8Array | null }).bytes;
  if (!bytes || bytes.length > MAX_IMAGE_BYTES) return missing(410);
  const body = new Uint8Array(bytes);
  return new Response(body, { status: 200, headers: imageHeaders({ id: row.id, mime: row.mime, size: body.length }) });
}

/** DELETE /api/images/{id} — takedown, `Authorization: Bearer <JEBI_ADMIN_TOKEN>`. → { removed: true } */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!isAdmin(req.headers.get('authorization'), process.env.JEBI_ADMIN_TOKEN)) {
    return Response.json({ error: 'Not allowed.' }, { status: 401, headers });
  }
  const { id } = await ctx.params;
  if (!IMAGE_ID_RE.test(id)) return Response.json({ error: 'Not found.' }, { status: 404, headers });
  const ok = await takeDown(id);
  if (ok) console.warn('[images] taken down', id);
  return ok ? Response.json({ removed: true, id }, { headers }) : Response.json({ error: 'Not found.' }, { status: 404, headers });
}
