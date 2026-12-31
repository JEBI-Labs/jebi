import type { NextRequest } from 'next/server';
import { errorReply, fail, json, rateLimit } from '@/lib/http';
import { PROOF_ID_RE, proofsOn, readProofRequest } from '@/lib/kproof';

/** GET /api/proofs/{id} — how a KProof request is going; when it is proven, the transaction to send. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    rateLimit(req, 'proofs', 'read');
    if (!proofsOn()) return fail('KProof cards are off', 503);
    const { id } = await ctx.params;
    if (!PROOF_ID_RE.test(id)) return fail('invalid id');
    return json(await readProofRequest(id));
  } catch (e) {
    return errorReply(e, 'proofs.get');
  }
}
