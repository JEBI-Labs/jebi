/**
 * EntryPoint v0.9 sponsorship wired to the database, the RPC and the public bundler. Everything is
 * undefined while JEBI_PAYMASTER_V09 and JEBI_PAYMASTER_V09_SIGNER_KEY are unset (lib/config.ts);
 * submission also needs JEBI_BUNDLER_V09_URL. The v0.8 path (paymaster-deps.ts) does not depend on this.
 */
import { parseAbiItem, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  blockRegistry, blockSelector, checkDojang, CHAIN_ID, ENTRY_POINT_ABI, ENTRY_POINT_V09, ERC1967_IMPLEMENTATION_SLOT,
} from '@jebi/core';
import { createBundlerClient } from './bundler-client';
import type { BundlerV09Deps, OpRow } from './bundler-v09';
import { prisma } from './db';
import type { PaymasterReserve, PaymasterService } from './erc7677';
import { ipBucket } from './http';
import { limiter } from './rate-limit';
import { withLock } from './reservation';
import { KINDS_V09, reserveV09, uop09Key } from './reserve-v09';
import { baseUrl, CONFIG, demoAttestations, giwaClient, stampSchemaUid } from './server-config';
import { deriveSponsoredCall } from './sponsor';
import type { UserOpPolicyDeps } from './userop';
import { V09_PROFILE } from './userop-v09';

export const paymasterV09 = CONFIG.paymasterV09
  ? { address: CONFIG.paymasterV09.address, signer: privateKeyToAccount(CONFIG.paymasterV09.signerKey) }
  : undefined;

const DAY_MS = 86_400_000;
const USER_OP_EVENT_ABI = parseAbiItem('event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)');

function policyDeps(): UserOpPolicyDeps | undefined {
  if (!CONFIG.paymasterV09) return undefined;
  const now = () => BigInt(Math.floor(Date.now() / 1000));
  return {
    limits: CONFIG.paymasterV09.limits,
    now,
    baseFee: async () => (await giwaClient.getBlock({ blockTag: 'latest' })).baseFeePerGas ?? 0n,
    getCode: (address) => giwaClient.getCode({ address }),
    getImplementationSlot: (address) => giwaClient.getStorageAt({ address, slot: ERC1967_IMPLEMENTATION_SLOT }),
    getNonce: (sender, key) => giwaClient.readContract({ address: ENTRY_POINT_V09, abi: ENTRY_POINT_ABI, functionName: 'getNonce', args: [sender, key] }),
    dojang: (account) => checkDojang(giwaClient, account, demoAttestations),
    loadCard: (shortId) => prisma.blink.findFirst({ where: { shortId, deletedAt: null } }),
    derive: (blink, stage, account) => deriveSponsoredCall(blink, stage, account, {}, { postOpts: { baseUrl, stampSchemaUid, demoAttestations }, now }),
  };
}

export async function paymasterV09Deposit(): Promise<bigint> {
  return paymasterV09 ? giwaClient.readContract({ address: ENTRY_POINT_V09, abi: ENTRY_POINT_ABI, functionName: 'balanceOf', args: [paymasterV09.address] }) : 0n;
}

/** The ERC-7677 service for one request; `ip` feeds the per-network daily limit. */
export function paymasterV09Service(ip: string): PaymasterService | undefined {
  const deps = policyDeps();
  if (!paymasterV09 || !deps) return undefined;
  const limits = CONFIG.paymasterV09!.limits;
  return {
    address: paymasterV09.address, deps, profile: V09_PROFILE, deposit: paymasterV09Deposit,
    sign: (hash) => paymasterV09!.signer.signMessage({ message: { raw: hash } }),
    reserve: async (row): Promise<PaymasterReserve> => {
      // Counted here, after the whole policy passed: only requests that could be signed use it up.
      if (!limiter.hit(`paymaster-v09:day:${ipBucket(ip)}`, limits.perIpDaily, DAY_MS).ok) return { ok: false, reason: 'ip' };
      return reserveV09(prisma, limits, row);
    },
  };
}

const SPONSORABLE = new Set(blockRegistry.blocks
  .filter((b) => b.sponsorable && typeof b.target === 'string' && b.chainId === CHAIN_ID)
  .map((b) => `${(b.target as string).toLowerCase()}:${blockSelector(b)}`));

type Row = { id: string; account: string; nonce: string; shortId: string; stage: number; status: string; createdAt: Date; validUntil: Date | null };
const toOpRow = (r: Row | null): OpRow | null => r && ({ ...r, nonce: `0x${r.nonce.slice('uop09:'.length).split('#')[0]}` as Hex });

export function bundlerV09Deps(): BundlerV09Deps | undefined {
  const policy = policyDeps();
  if (!policy || !paymasterV09 || !CONFIG.bundlerV09Url) return undefined;
  return {
    policy, paymaster: paymasterV09.address, paymasterSigner: paymasterV09.signer.address, sponsorableCalls: SPONSORABLE,
    bundler: createBundlerClient(CONFIG.bundlerV09Url, CONFIG.rpc.timeoutMs),
    chain: {
      latestBlock: async () => { const b = await giwaClient.getBlock({ blockTag: 'latest' }); return { number: b.number, timestamp: b.timestamp }; },
      findEvent: async (userOpHash, fromBlock, toBlock) =>
        (await giwaClient.getLogs({ address: ENTRY_POINT_V09, event: USER_OP_EVENT_ABI, args: { userOpHash }, fromBlock, toBlock })).map((l) => l.transactionHash),
      getTransactionReceipt: (a) => giwaClient.getTransactionReceipt(a),
      getBlock: (a) => giwaClient.getBlock(a),
    },
    findSigned: async (sender, nonce) => {
      const key = uop09Key(nonce);
      return toOpRow(await prisma.sponsoredCall.findFirst({
        where: { account: sender.toLowerCase(), kind: { in: KINDS_V09 }, OR: [{ nonce: key }, { nonce: { startsWith: `${key}#` } }] }, orderBy: { createdAt: 'desc' },
      }));
    },
    claim: (row, userOpHash) => withLock(prisma, `bundler-v09:${row.account}`, async (tx) => {
      const busy = await tx.sponsoredCall.count({ where: { account: row.account, kind: { in: KINDS_V09 }, status: { in: ['sending', 'submitted'] }, validUntil: { gt: new Date() } } });
      if (busy > 0) return false;
      const r = await tx.sponsoredCall.updateMany({ where: { id: row.id, status: 'signed', userOpHash: null }, data: { status: 'sending', userOpHash: userOpHash.toLowerCase() } });
      return r.count === 1;
    }).catch((e) => { if ((e as { code?: string }).code === 'P2002') return false; throw e; }),
    mark: async (id, status) => { await prisma.sponsoredCall.update({ where: { id }, data: { status } }); },
    findByHash: async (hash) => {
      const r = await prisma.sponsoredCall.findUnique({ where: { userOpHash: hash.toLowerCase() } });
      return r && KINDS_V09.includes(r.kind) ? toOpRow(r) : null;
    },
  };
}
