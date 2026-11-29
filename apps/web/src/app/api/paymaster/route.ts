import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE } from '@/lib/cors';
import { handlePaymasterRpc, RpcError } from '@/lib/erc7677';
import { paymaster, paymasterDeposit, reserveSignedOp, userOpDeps } from '@/lib/paymaster-deps';
import { HttpError, options, rateLimit, readJson } from '@/lib/http';
import { logError } from '@/lib/log';

export const OPTIONS = options;

/**
 * POST /api/paymaster — ERC-7677 paymaster web service (JSON-RPC) for JEBI's VerifyingPaymaster
 * on EntryPoint v0.8. Wallets reach it through EIP-5792 `paymasterService` with
 * `context: { card: "<shortId>", stage: <n> }`. Off (404) unless JEBI_PAYMASTER and
 * JEBI_PAYMASTER_SIGNER_KEY are set and valid. Policy: lib/userop.ts.
 */
export async function POST(req: NextRequest) {
  const deps = userOpDeps();
  if (!paymaster || !deps) return NextResponse.json({ error: 'paymaster is not enabled' }, { status: 404, headers: NO_STORE });
  let id: unknown = null;
  const reply = (payload: object, status = 200) => NextResponse.json({ jsonrpc: '2.0', id, ...payload }, { status, headers: NO_STORE });
  try {
    rateLimit(req, 'paymaster', 'write');
    const body = await readJson<{ id?: unknown; method?: unknown; params?: unknown }>(req, 16_384);
    id = body?.id ?? null;
    if (!body || typeof body.method !== 'string') return reply({ error: { code: -32600, message: 'invalid request' } });
    const sender = Array.isArray(body.params) ? (body.params[0] as { sender?: unknown })?.sender : undefined;
    if (typeof sender === 'string') rateLimit(req, 'paymaster', 'write', sender);
    const result = await handlePaymasterRpc(body.method, body.params, {
      address: paymaster.address,
      sign: (hash) => paymaster!.signer.signMessage({ message: { raw: hash } }),
      deps,
      reserve: reserveSignedOp,
      deposit: paymasterDeposit,
    });
    return reply({ result });
  } catch (e) {
    if (e instanceof RpcError) return reply({ error: { code: e.code, message: e.message } });
    if (e instanceof HttpError) return reply({ error: { code: e.status === 429 ? -32005 : -32600, message: e.message } }, e.status === 429 ? 429 : 200);
    logError('paymaster', e);
    return reply({ error: { code: -32603, message: 'internal error' } });
  }
}
