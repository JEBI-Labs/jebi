import { NextRequest, NextResponse } from 'next/server';
import { blockRegistry, blockSpecHash, canonicalJson, registryBlockId } from '@jebi/core';
import { CORS_HEADERS } from '@/lib/cors';

export async function OPTIONS() { return new NextResponse(null, { headers: CORS_HEADERS }); }

/**
 * GET /api/registry/{slug} — one seed block's definition, exactly as hashed for JebiRegistry:
 * `canonical` is the canonical JSON and `specHash` its keccak256 (the `uri` of on-chain entries).
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const block = blockRegistry.get(id);
  if (!block) return NextResponse.json({ error: 'unknown block' }, { status: 404, headers: CORS_HEADERS });
  return NextResponse.json(
    { blockId: registryBlockId(block.id), specHash: blockSpecHash(block), canonical: canonicalJson(block), block },
    { headers: CORS_HEADERS },
  );
}
