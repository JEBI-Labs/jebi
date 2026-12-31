import type { NextRequest } from 'next/server';
import { errorReply, fail, json, rateLimit } from '@/lib/http';
import { PROOF_ID_RE, proofsOn, readProofRequest } from '@/lib/kproof';

/** GET /api/proofs/{id} — how a KProof request is going; when it is proven, the transaction to send. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    // A name of its own: the page asks every 3 seconds, which must not use up the limit for new requests.
    rateLimit(req, 'proofs.read', 'read');
    if (!proofsOn()) return fail('KProof cards are off', 503);
    const { id } = await ctx.params;
    if (!PROOF_ID_RE.test(id)) return fail('invalid id');
    return json(await readProofRequest(id));
  } catch (e) {
    return errorReply(e, 'proofs.get');
  }
}
