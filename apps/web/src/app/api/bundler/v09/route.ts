import { NextRequest, NextResponse } from 'next/server';
import { handleBundlerV09Rpc } from '@/lib/bundler-v09';
import { NO_STORE } from '@/lib/cors';
import { options, rateLimit } from '@/lib/http';
import { jsonRpc } from '@/lib/json-rpc';
import { bundlerV09Deps } from '@/lib/paymaster-v09-deps';

export const OPTIONS = options;

const READS = new Set(['eth_chainId', 'eth_supportedEntryPoints', 'eth_getUserOperationReceipt', 'jebi_getUserOperationStatus', 'jebi_getUserOperationGasPrice']);

/**
 * POST /api/bundler/v09 — submits JEBI-sponsored EntryPoint v0.9 operations to GIWA's public bundler,
 * once, and reports their outcome from sealed blocks. JSON-RPC: eth_chainId, eth_supportedEntryPoints,
 * eth_estimateUserOperationGas, eth_sendUserOperation, eth_getUserOperationReceipt,
 * jebi_getUserOperationGasPrice, jebi_getUserOperationStatus. Off (404) unless the v0.9 paymaster is on
 * and JEBI_BUNDLER_V09_URL is set. Rules: lib/bundler-v09.ts.
 */
export async function POST(req: NextRequest) {
  const deps = bundlerV09Deps();
  if (!deps) return NextResponse.json({ error: 'the v0.9 bundler is not enabled' }, { status: 404, headers: NO_STORE });
  return jsonRpc(req, 'bundler-v09', async (method, params) => {
    // Separate counters: polling a result never uses up the requests a user needs to send one.
    if (READS.has(method)) rateLimit(req, 'bundler-v09-read', 'read');
    else rateLimit(req, 'bundler-v09', 'write');
    return handleBundlerV09Rpc(method, Array.isArray(params) ? params : [], deps);
  });
}
