/** Wires lib/sponsor.ts to Prisma, the GIWA client and the relayer transaction manager. Server only. */
import { checkDojang, sponsorSalt, type TxPayload } from '@jebi/core';
import { prisma } from './db';
import { CONFIG, baseUrl, demoAttestations, giwaClient, stampSchemaUid } from './server-config';
import { relayerAccount, sponsorPolicy } from './relayer';
import { relayerDeps, relayerQueue } from './relayer-runtime';
import { sendRelayed } from './relayer-tx';
import { reserveDaily, type Tx } from './reservation';
import type { SponsorDeps, SubmitDeps } from './sponsor';

const KIND = 'relay';
const count = (db: Tx | typeof prisma, since: Date, account?: string) =>
  db.sponsoredCall.count({ where: { kind: KIND, createdAt: { gte: since }, ...(account ? { account } : {}) } });

export function sponsorDeps(): SponsorDeps | undefined {
  if (!sponsorPolicy || !relayerAccount) return undefined;
  return {
    policy: sponsorPolicy,
    now: () => BigInt(Math.floor(Date.now() / 1000)),
    relayerBalance: () => giwaClient.getBalance({ address: relayerAccount!.address }),
    // Every row counts toward the caps, failed attempts included (web audit S-2b).
    countSince: (since, account) => count(prisma, new Date(Number(since) * 1000), account),
    dojang: (account) => checkDojang(giwaClient, account, demoAttestations),
    getCode: (account) => giwaClient.getCode({ address: account }),
    queueHealthy: async () => (await relayerQueue())?.healthy ?? false,
    salt: sponsorSalt(CONFIG.baseUrl),
    postOpts: { baseUrl, stampSchemaUid, demoAttestations },
  };
}

export function submitDeps(): SubmitDeps | undefined {
  const base = sponsorDeps();
  if (!base || !relayerAccount || !relayerDeps) return undefined;
  const relayer = relayerAccount.address;
  const policy = base.policy;
  return {
    ...base,
    verifyTypedData: (args) => giwaClient.verifyTypedData(args as unknown as Parameters<typeof giwaClient.verifyTypedData>[0]),
    reserve: async (row) => {
      try {
        const r = await reserveDaily(prisma, {
          lock: 'sponsor:relay', account: row.account, now: new Date(),
          limits: { perAccount: policy.perWalletDaily, global: policy.globalDaily, cooldownSeconds: policy.cooldownSeconds },
          count: (tx, since, account) => count(tx, since, account),
          lastAt: async (tx, account) => (await tx.sponsoredCall.findFirst({ where: { kind: KIND, account }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }))?.createdAt ?? null,
          insert: (tx) => tx.sponsoredCall.create({ data: { ...row, kind: KIND, status: 'pending' } }),
        });
        return r.ok ? { ok: true, id: r.row.id } : { ok: false, reason: r.reason, retryAfter: r.retryAfter };
      } catch (e) {
        if ((e as { code?: string }).code === 'P2002') return { ok: false, reason: 'replay' };
        throw e;
      }
    },
    estimateGas: (tx: TxPayload) => giwaClient.estimateGas({ account: relayer, to: tx.to, data: tx.data, value: BigInt(tx.value) }),
    send: (tx: TxPayload, gas: bigint, refId: string) =>
      sendRelayed({ kind: 'relay', refId, to: tx.to, data: tx.data, value: BigInt(tx.value), gas }, relayerDeps!),
    markSubmitted: async (id, txHash) => { await prisma.sponsoredCall.update({ where: { id }, data: { status: 'submitted', txHash: txHash.toLowerCase() } }); },
    markFailed: async (id) => { await prisma.sponsoredCall.update({ where: { id }, data: { status: 'failed' } }); },
  };
}

/** For the points claim: who signed the sponsored tx `hash`, for which card and stage. */
export async function sponsoredRecord(hash: string): Promise<{ account: string; shortId: string; stage: number } | null> {
  const r = await prisma.sponsoredCall.findUnique({ where: { txHash: hash.toLowerCase() } });
  return r && r.kind === KIND ? { account: r.account, shortId: r.shortId, stage: r.stage } : null;
}
