/** One JSON-RPC POST: capped body, rate limits, and errors in the shape the ERC-4337 routes answer with. */
import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE } from './cors';
import { RpcError } from './erc7677';
import { HttpError, readJson } from './http';
import { logError } from './log';

export async function jsonRpc(req: NextRequest, where: string, run: (method: string, params: unknown) => Promise<unknown>) {
  let id: unknown = null;
  const reply = (payload: object, status = 200) => NextResponse.json({ jsonrpc: '2.0', id, ...payload }, { status, headers: NO_STORE });
  try {
    const body = await readJson<{ id?: unknown; method?: unknown; params?: unknown }>(req, 16_384);
    id = body?.id ?? null;
    if (!body || typeof body.method !== 'string') return reply({ error: { code: -32600, message: 'invalid request' } });
    return reply({ result: await run(body.method, body.params) });
  } catch (e) {
    if (e instanceof RpcError) return reply({ error: { code: e.code, message: e.message } });
    if (e instanceof HttpError) return reply({ error: { code: e.status === 429 ? -32005 : -32600, message: e.message } }, e.status === 429 ? 429 : 200);
    logError(where, e);
    return reply({ error: { code: -32603, message: 'internal error' } });
  }
}
