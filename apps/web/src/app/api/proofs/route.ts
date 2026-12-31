import type { NextRequest } from 'next/server';
import { isAddress, type Hex } from 'viem';
import { errorReply, fail, json, rateLimit, readJson } from '@/lib/http';
import { createProofRequest, gateBySlug, proofsOn } from '@/lib/kproof';

/** POST /api/proofs `{ gate, account }` — a KProof request for this wallet (lib/kproof.ts). */
export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'proofs', 'write');
    if (!proofsOn()) return fail('KProof cards are off', 503);
    const b = await readJson<{ gate?: unknown; account?: unknown }>(req, 1024);
    const gate = gateBySlug(b?.gate);
    if (!gate) return fail('unknown gate');
    if (typeof b.account !== 'string' || !isAddress(b.account, { strict: false })) return fail('invalid account');
    rateLimit(req, 'proofs', 'write', b.account.toLowerCase());
    return json(await createProofRequest(gate, b.account as Hex), 201);
  } catch (e) {
    return errorReply(e, 'proofs.post');
  }
}
