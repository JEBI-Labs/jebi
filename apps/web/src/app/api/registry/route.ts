import { NextRequest, NextResponse } from 'next/server';
import { blockRegistry, toBlockInfo, onchainInfo, BLOCK_CATEGORIES, type BlockCategory } from '@jebi/core';
import { CORS_HEADERS } from '@/lib/cors';
import { errorReply, rateLimit } from '@/lib/http';
import { registryAddress, registryRecords } from '@/lib/onchain-registry';

export async function OPTIONS() { return new NextResponse(null, { headers: CORS_HEADERS }); }

/** GET /api/registry?q=&category=&project= — whitelisted blocks with their derived forms. */
export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'registry', 'read');
  } catch (e) {
    return errorReply(e, 'registry');
  }
  const sp = req.nextUrl.searchParams;
  const category = sp.get('category') || undefined;
  if (category && !BLOCK_CATEGORIES.includes(category as BlockCategory)) {
    return NextResponse.json({ error: `unknown category ${category}` }, { status: 400, headers: CORS_HEADERS });
  }
  // JEBI_REGISTRY: each block also carries its JebiRegistry record (absent when unset/unreadable).
  const onchain = await registryRecords();
  const blocks = blockRegistry
    .search({ q: sp.get('q') ?? undefined, category, project: sp.get('project') || undefined })
    .map((b) => (onchain ? { ...toBlockInfo(b), onchain: onchainInfo(b, onchain.get(b.id)) } : toBlockInfo(b)));
  return NextResponse.json(
    { blocks, categories: BLOCK_CATEGORIES, ...(onchain ? { onchainRegistry: registryAddress } : {}) },
    { headers: CORS_HEADERS },
  );
}
