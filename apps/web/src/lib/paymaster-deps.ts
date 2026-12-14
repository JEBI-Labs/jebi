/**
 * JEBI_PAYMASTER + JEBI_PAYMASTER_SIGNER_KEY (server secret): ERC-7677 paymaster service and,
 * with JEBI_RELAYER_KEY too, the restricted private bundler. Undefined when unset or malformed
 * (lib/config.ts logs why). Signed operations are rows in SponsoredCall (kind 'userop',
 * nonce 'uop:<hex nonce>'), reserved atomically under the lock "sponsor:userop".
 */
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { checkDojang, ENTRY_POINT_ABI, ENTRY_POINT_V08 } from '@jebi/core';
import { prisma } from './db';
import { CONFIG, baseUrl, demoAttestations, giwaClient, stampSchemaUid } from './server-config';
import { deriveSponsoredCall } from './sponsor';
import { reserveDaily, type Tx } from './reservation';
import type { UserOpPolicyDeps } from './userop';
import type { PaymasterReserve } from './erc7677';

export const paymaster = CONFIG.paymaster
  ? { address: CONFIG.paymaster.address, signer: privateKeyToAccount(CONFIG.paymaster.signerKey) }
  : undefined;

const KIND = 'userop';
export const uopKey = (nonce: string) => `uop:${BigInt(nonce).toString(16)}`;
const count = (db: Tx | typeof prisma, since: Date, account?: string) =>
  db.sponsoredCall.count({ where: { kind: KIND, createdAt: { gte: since }, ...(account ? { account } : {}) } });

/** The policy dependencies: canonical RPC reads (fail closed), cards from the database. */
export function userOpDeps(): UserOpPolicyDeps | undefined {
  if (!CONFIG.paymaster) return undefined;
  const now = () => BigInt(Math.floor(Date.now() / 1000));
  return {
    limits: CONFIG.paymaster.limits,
    now,
    baseFee: async () => (await giwaClient.getBlock({ blockTag: 'latest' })).baseFeePerGas ?? 0n,
    getCode: (address) => giwaClient.getCode({ address }),
    dojang: (account) => checkDojang(giwaClient, account, demoAttestations),
    loadCard: (shortId) => prisma.blink.findFirst({ where: { shortId, deletedAt: null } }),
    derive: (blink, stage, account) => deriveSponsoredCall(blink, stage, account, {}, { postOpts: { baseUrl, stampSchemaUid, demoAttestations }, now }),
  };
}

/** Count → decide → insert in one locked transaction; a retry for the same sender + nonce reuses its slot. */
export async function reserveSignedOp(row: { sender: string; nonce: string; shortId: string; stage: number; target: string }): Promise<PaymasterReserve> {
  const limits = CONFIG.paymaster!.limits;
  const account = row.sender.toLowerCase();
  const nonce = uopKey(row.nonce);
  const existing = await prisma.sponsoredCall.findUnique({ where: { account_nonce: { account, nonce } } });
  if (existing) {
    // Same nonce: at most one of the signed variants can ever execute. Only while still unsent.
    return existing.status === 'signed' && existing.shortId === row.shortId && existing.stage === row.stage
      ? { ok: true } : { ok: false, reason: 'account' };
  }
  try {
    const r = await reserveDaily(prisma, {
      lock: 'sponsor:userop', account, now: new Date(),
      limits: { perAccount: limits.perWalletDaily, global: limits.globalDaily },
      count: (tx, since, a) => count(tx, since, a),
      insert: (tx) => tx.sponsoredCall.create({ data: { account, nonce, kind: KIND, shortId: row.shortId, stage: row.stage, target: row.target.toLowerCase(), status: 'signed' } }),
    });
    return r.ok ? { ok: true } : { ok: false, reason: r.reason };
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return { ok: true }; // a concurrent retry of the same nonce won
    throw e;
  }
}

export async function paymasterDeposit(): Promise<bigint> {
  if (!paymaster) return 0n;
  return giwaClient.readContract({ address: ENTRY_POINT_V08, abi: ENTRY_POINT_ABI, functionName: 'balanceOf', args: [paymaster.address as Hex] }) as Promise<bigint>;
}
