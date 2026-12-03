import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { verifyExecution, verifyBatchExecution, NotABatchError, PointsError, type ReceiptClient } from '@/lib/points';
import { recordClaim } from '@/lib/points-ledger';
import { CONFIG, clientFor, router, routerV2, stampSchemaUid } from '@/lib/server-config';
import { relayerAddress } from '@/lib/relayer';
import { sponsoredRecord } from '@/lib/sponsor-deps';
import { errorReply, fail, json, options, rateLimit, readJson } from '@/lib/http';
import { logEvent } from '@/lib/log';
import { isClaimVia } from '@/lib/embed-partners';

export const OPTIONS = options;

const TX_RE = /^0x[0-9a-fA-F]{64}$/;
const intOf = (v: unknown) => (typeof v === 'string' && /^\d{1,2}$/.test(v) ? Number(v) : v);

/**
 * POST /api/points/claim { shortId, txHash, stage? } — verifies a confirmed execution of the
 * card on-chain and credits MOI points. One transaction credits exactly one card, once: a repeat
 * returns alreadyClaimed; the same transaction against another card is refused (409).
 *
 * Batched runs (EIP-5792): { shortId, txHash, stages: number[] } claims several stages executed
 * by one transaction the user sent to their own smart account. Each stage is credited only when
 * the receipt carries its strict evidence; the response lists every claimed stage with `credited`
 * and, when not, a `reason`. Daily limits may reduce the credit (`capped`). See docs/registry.md.
 */
export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'claim', 'write');
    const body = await readJson<{ shortId?: unknown; txHash?: unknown; stage?: unknown; stages?: unknown; via?: unknown }>(req, 4096);
    if (!body || typeof body !== 'object' || Object.keys(body).some((k) => !['shortId', 'txHash', 'stage', 'stages', 'via'].includes(k))) return fail('invalid body');
    // Where the run came from ("embed" or "embed:<partner>"): self-reported by the client, logged only.
    if (body.via !== undefined && !isClaimVia(body.via)) return fail('invalid via');
    const via = typeof body.via === 'string' ? body.via : null;
    if (typeof body.shortId !== 'string' || !/^[0-9a-z]{4,16}$/.test(body.shortId)) return fail('invalid shortId');
    if (typeof body.txHash !== 'string' || !TX_RE.test(body.txHash)) return fail('invalid txHash');
    let stage: number | undefined;
    if (body.stage !== undefined && body.stage !== null) {
      stage = intOf(body.stage) as number;
      if (!Number.isInteger(stage) || stage < 0) return fail('invalid stage');
    }
    let stages: number[] | undefined;
    if (body.stages !== undefined && body.stages !== null) {
      if (!Array.isArray(body.stages) || body.stages.length === 0 || body.stages.length > 16) return fail('invalid stages');
      stages = body.stages.map((v) => intOf(v) as number);
      if (stages.some((n) => !Number.isInteger(n) || n < 0)) return fail('invalid stages');
    }

    const blink = await prisma.blink.findUnique({ where: { shortId: body.shortId } });
    if (!blink) return fail('not found', 404);

    const txHash = body.txHash.toLowerCase();
    const prior = await prisma.pointClaim.findUnique({ where: { txHash } });
    if (prior) {
      if (prior.shortId !== blink.shortId) return fail('this transaction was already credited to another card', 409);
      const rows = await prisma.pointEvent.findMany({ where: { txHash } });
      return json({ txHash, alreadyClaimed: true, credited: rows.map((e) => ({ account: e.account, reason: e.reason, points: e.points })) });
    }

    const clients = (id: number) => clientFor(id) as unknown as ReceiptClient | undefined;
    const common = { blink, txHash, router, routerV2, clientFor: clients, createdAt: blink.createdAt, stampSchemaUid };
    const ledger = async (v: { executor: string; chainId: number; stage: number; units: number; free: boolean; minedAt?: Date }) => {
      const r = await recordClaim(prisma, {
        txHash, shortId: blink.shortId, creator: blink.creator, executor: v.executor, chainId: v.chainId,
        stage: v.stage, units: v.units, free: v.free, minedAt: v.minedAt, legacyCard: blink.legacy,
      }, CONFIG.points);
      if (r.status === 'already' && r.shortId !== blink.shortId) return { conflict: true as const };
      logEvent('points_claim', { shortId: blink.shortId, txHash, executor: v.executor, units: v.units, free: v.free, status: r.status, capped: r.status === 'credited' ? r.capped.join('; ') : '', via_self_reported: via });
      return { conflict: false as const, alreadyClaimed: r.status === 'already', credited: r.credits, capped: r.status === 'credited' ? r.capped : [] };
    };

    if (stages) {
      try {
        const batch = await verifyBatchExecution({ ...common, stages });
        const credited = batch.stages.filter((s) => s.credited);
        const w = await ledger({ executor: batch.executor, chainId: batch.chainId, stage: credited[0].stage, units: credited.length, free: batch.free, minedAt: batch.minedAt });
        if (w.conflict) return fail('this transaction was already credited to another card', 409);
        return json({ txHash: batch.txHash, alreadyClaimed: w.alreadyClaimed, batch: true, executor: batch.executor, chainId: batch.chainId, stages: batch.stages, credited: w.credited, capped: w.capped });
      } catch (e) {
        if (!(e instanceof NotABatchError)) throw e;
        // An ordinary transaction: fall through to the single-stage check.
        if (stage === undefined) stage = stages[0];
      }
    }
    const verified = await verifyExecution({
      ...common, stage,
      ...(relayerAddress ? { sponsor: { relayer: relayerAddress, lookup: sponsoredRecord } } : {}),
    });
    const w = await ledger({ ...verified, units: 1 });
    if (w.conflict) return fail('this transaction was already credited to another card', 409);
    return json({
      txHash: verified.txHash, alreadyClaimed: w.alreadyClaimed,
      executor: verified.executor, stage: verified.stage, chainId: verified.chainId, routed: verified.routed,
      credited: w.credited, capped: w.capped,
    });
  } catch (e) {
    if (e instanceof PointsError) return fail(e.message, e.status);
    return errorReply(e, 'points.claim');
  }
}
