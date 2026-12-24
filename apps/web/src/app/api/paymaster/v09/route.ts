import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE } from '@/lib/cors';
import { handlePaymasterRpc } from '@/lib/erc7677';
import { clientIp, options, rateLimit } from '@/lib/http';
import { jsonRpc } from '@/lib/json-rpc';
import { paymasterV09Service } from '@/lib/paymaster-v09-deps';

export const OPTIONS = options;

/**
 * POST /api/paymaster/v09 — ERC-7677 paymaster service for EntryPoint v0.9: JEBI pays the gas of one
 * sponsorable card step run by a GIWA smart account (passkey accounts included, new ones too).
 * `context: { card: "<shortId>", stage: <n> }`. Off (404) unless JEBI_PAYMASTER_V09 and
 * JEBI_PAYMASTER_V09_SIGNER_KEY are set and valid. Policy: lib/userop.ts with lib/userop-v09.ts.
 */
export async function POST(req: NextRequest) {
  const service = paymasterV09Service(clientIp(req));
  if (!service) return NextResponse.json({ error: 'the v0.9 paymaster is not enabled' }, { status: 404, headers: NO_STORE });
  return jsonRpc(req, 'paymaster-v09', async (method, params) => {
    const sender = Array.isArray(params) ? (params[0] as { sender?: unknown } | null)?.sender : undefined;
    rateLimit(req, 'paymaster-v09', 'write', typeof sender === 'string' ? sender.slice(0, 42) : null);
    return handlePaymasterRpc(method, params, service);
  });
}
