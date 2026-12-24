import { NextRequest, NextResponse } from 'next/server';
import { encodeFunctionData, type Hex } from 'viem';
import { blockRegistry, blockSelector, CHAIN_ID, ENTRY_POINT_ABI, ENTRY_POINT_V08 } from '@jebi/core';
import { NO_STORE } from '@/lib/cors';
import { prisma } from '@/lib/db';
import { CONFIG, giwaClient } from '@/lib/server-config';
import { relayerAccount } from '@/lib/relayer';
import { relayerDeps } from '@/lib/relayer-runtime';
import { sendRelayed } from '@/lib/relayer-tx';
import { withLock } from '@/lib/reservation';
import { lookupReceipt } from '@/lib/sealed-receipt';
import { paymaster, uopKey, userOpDeps } from '@/lib/paymaster-deps';
import { handleBundlerRpc, type BundlerDeps } from '@/lib/bundler';
import { RpcError } from '@/lib/erc7677';
import { HttpError, options, rateLimit, readJson } from '@/lib/http';
import { logError } from '@/lib/log';

export const OPTIONS = options;

const SPONSORABLE = new Set(blockRegistry.blocks
  .filter((b) => b.sponsorable && typeof b.target === 'string' && b.chainId === CHAIN_ID)
  .map((b) => `${(b.target as string).toLowerCase()}:${blockSelector(b)}`));

function deps(): BundlerDeps | undefined {
  const policy = userOpDeps();
  if (!CONFIG.bundler || !policy || !paymaster || !relayerAccount || !relayerDeps) return undefined;
  const relayer = relayerAccount.address;
  const handleOps = (op: Parameters<BundlerDeps['send']>[0]) =>
    encodeFunctionData({ abi: ENTRY_POINT_ABI, functionName: 'handleOps', args: [[op], relayer] });
  return {
    policy,
    paymaster: paymaster.address,
    paymasterSigner: paymaster.signer.address,
    sponsorableCalls: SPONSORABLE,
    userOpHash: (op) => giwaClient.readContract({ address: ENTRY_POINT_V08, abi: ENTRY_POINT_ABI, functionName: 'getUserOpHash', args: [op] }) as Promise<Hex>,
    findSigned: async (sender, nonce) => {
      const r = await prisma.sponsoredCall.findUnique({ where: { account_nonce: { account: sender.toLowerCase(), nonce: uopKey(nonce) } } });
      return r && r.kind === 'userop' ? { id: r.id, shortId: r.shortId, stage: r.stage, status: r.status } : null;
    },
    claim: (row, sender, userOpHash) => withLock(prisma, `bundler:${sender.toLowerCase()}`, async (tx) => {
      const busy = await tx.sponsoredCall.count({ where: { kind: 'userop', account: sender.toLowerCase(), status: { in: ['sending', 'submitted'] } } });
      if (busy > 0) return false;
      const r = await tx.sponsoredCall.updateMany({ where: { id: row.id, status: 'signed', userOpHash: null }, data: { status: 'sending', userOpHash: userOpHash.toLowerCase() } });
      return r.count === 1;
    }).catch((e) => { if ((e as { code?: string }).code === 'P2002') return false; throw e; }),
    simulate: async (op) => { await giwaClient.call({ account: relayer, to: ENTRY_POINT_V08, data: handleOps(op) }); },
    send: (op, gas, fees, refId) => sendRelayed({ kind: 'bundle', refId, to: ENTRY_POINT_V08, data: handleOps(op), value: 0n, gas, ...fees }, relayerDeps!),
    markSubmitted: async (id, txHash) => { await prisma.sponsoredCall.update({ where: { id }, data: { status: 'submitted', txHash: txHash.toLowerCase() } }); },
    markFailed: async (id) => { await prisma.sponsoredCall.update({ where: { id }, data: { status: 'failed' } }); },
    find: async (hash) => {
      const r = await prisma.sponsoredCall.findUnique({ where: { userOpHash: hash.toLowerCase() } });
      return r?.txHash ? { txHash: r.txHash as Hex } : null;
    },
    // null (still pending for the wallet, which polls) until the block is sealed.
    receipt: async (txHash) => {
      try {
        const r = await lookupReceipt(giwaClient, txHash);
        if (r.state !== 'sealed') return null;
        return JSON.parse(JSON.stringify(r.receipt, (_k, v) => (typeof v === 'bigint' ? `0x${v.toString(16)}` : v)));
      } catch {
        return null;
      }
    },
  };
}

/**
 * POST /api/bundler — JEBI's restricted private bundler (JSON-RPC: eth_chainId,
 * eth_supportedEntryPoints, eth_estimateUserOperationGas, eth_sendUserOperation,
 * eth_getUserOperationReceipt). Relays only operations the JEBI paymaster signed for a card step
 * and would sign again now, from the relayer key through its nonce manager. Off (404) unless
 * JEBI_RELAYER_KEY, JEBI_PAYMASTER and JEBI_PAYMASTER_SIGNER_KEY are set (and JEBI_BUNDLER is not false).
 */
export async function POST(req: NextRequest) {
  const d = deps();
  if (!d) return NextResponse.json({ error: 'bundler is not enabled' }, { status: 404, headers: NO_STORE });
  let id: unknown = null;
  const reply = (payload: object, status = 200) => NextResponse.json({ jsonrpc: '2.0', id, ...payload }, { status, headers: NO_STORE });
  try {
    const body = await readJson<{ id?: unknown; method?: unknown; params?: unknown }>(req, 16_384);
    id = body?.id ?? null;
    if (!body || typeof body.method !== 'string') return reply({ error: { code: -32600, message: 'invalid request' } });
    const cheap = body.method === 'eth_chainId' || body.method === 'eth_supportedEntryPoints';
    rateLimit(req, 'bundler', cheap || body.method === 'eth_getUserOperationReceipt' ? 'read' : 'write');
    return reply({ result: await handleBundlerRpc(body.method, Array.isArray(body.params) ? body.params : [], d) });
  } catch (e) {
    if (e instanceof RpcError) return reply({ error: { code: e.code, message: e.message } });
    if (e instanceof HttpError) return reply({ error: { code: e.status === 429 ? -32005 : -32600, message: e.message } }, e.status === 429 ? 429 : 200);
    logError('bundler', e);
    return reply({ error: { code: -32603, message: 'internal error' } });
  }
}
