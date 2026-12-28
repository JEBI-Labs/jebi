import type { NextRequest } from 'next/server';
import { RUN_ID_RE, openRun, recordOperation, recordSkip, recordTransaction } from '@/lib/chat-run';
import { prisma } from '@/lib/db';
import { errorReply, fail, json, rateLimit, readJson } from '@/lib/http';
import { PointsError } from '@/lib/points';

const HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const isStage = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 16;

/**
 * POST /api/chat-runs — the page at /b/{card}/run tells how a run started from a chat went
 * (lib/chat-run.ts). `{ run, card }` when it opens, then for each step one of
 * `{ …, stages, txHash }`, `{ …, opHash }` (a passkey run) or `{ …, skipped }`. 409: not final yet, try again.
 */
export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'chat-run', 'write');
    const b = await readJson<Record<string, unknown>>(req, 2048);
    if (!b || typeof b !== 'object' || Object.keys(b).some((k) => !['run', 'card', 'stages', 'txHash', 'opHash', 'skipped'].includes(k))) return fail('invalid body');
    const { run, card, stages, txHash, opHash, skipped } = b;
    if (typeof run !== 'string' || !RUN_ID_RE.test(run)) return fail('invalid run');
    if (typeof card !== 'string' || !/^[0-9a-z]{4,16}$/.test(card)) return fail('invalid card');
    if ([txHash, opHash, skipped].filter((v) => v !== undefined).length > 1 || (stages !== undefined) !== (txHash !== undefined)) return fail('invalid body');
    const blink = await prisma.blink.findUnique({ where: { shortId: card } });
    if (!blink || blink.deletedAt) return fail('not found', 404);

    if (txHash !== undefined) {
      if (typeof txHash !== 'string' || !HASH_RE.test(txHash)) return fail('invalid txHash');
      if (!Array.isArray(stages) || !stages.every(isStage)) return fail('invalid stages');
      await recordTransaction(run, blink, stages, txHash.toLowerCase());
    } else if (opHash !== undefined) {
      if (typeof opHash !== 'string' || !HASH_RE.test(opHash)) return fail('invalid opHash');
      await recordOperation(run, blink, opHash.toLowerCase() as `0x${string}`);
    } else if (skipped !== undefined) {
      if (!isStage(skipped)) return fail('invalid stage');
      await recordSkip(run, blink, skipped);
    } else {
      await openRun(run, blink);
    }
    return json({ ok: true });
  } catch (e) {
    if (e instanceof PointsError) return fail(e.message, e.status);
    return errorReply(e, 'chat-runs');
  }
}
