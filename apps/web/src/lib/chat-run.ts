/**
 * Runs started from a chat app's card. The view in the chat makes a random id and opens
 * `/b/{card}/run?r={id}`; that page signs as usual and reports each finished step here; the view asks
 * for the state through the read-only MCP tool `run_result`.
 *
 * A step is written only after the server found its transaction on chain and matched it to this card
 * and stage (lib/points.ts, or the EntryPoint event of a passkey run), so the chat never shows a run
 * that did not happen. The id is a capability: whoever has it can see the run's transaction hashes,
 * which are public anyway. No wallet address is kept.
 */
import type { Blink } from '@prisma/client';
import { CHAIN_ID } from '@jebi/core';
import { operationStatus } from './bundler-v09';
import { safeStageSummaries } from './call-logic';
import { prisma } from './db';
import { bundlerV09Deps } from './paymaster-v09-deps';
import { NotABatchError, PointsError, verifyBatchExecution, verifyExecution, type ReceiptClient } from './points';
import { relayerAddress } from './relayer';
import { clientFor, router, routerV2, stampSchemaUid } from './server-config';
import { sponsoredRecord } from './sponsor-deps';

export const RUN_ID_RE = /^[0-9a-f]{32}$/;
export const RUN_TTL_MS = 86_400_000;
/** Block time against this server's clock: a step mined this long before the run opened still counts. */
const CLOCK_SLACK_MS = 120_000;

export interface RunStep {
  number: number;
  state: 'done' | 'skipped' | 'waiting';
  txHash: string | null;
  chainId: number;
}

export interface ChatRunView {
  /** none: the page was not opened (or the run is over a day old). done: the last step is over. */
  state: 'none' | 'open' | 'done';
  shortId: string | null;
  steps: RunStep[];
}

export const NONE_RUN: ChatRunView = { state: 'none', shortId: null, steps: [] };
const live = (createdAt: Date, now: number) => now - createdAt.getTime() < RUN_TTL_MS;

export async function readRun(id: string, now = Date.now()): Promise<ChatRunView> {
  if (!RUN_ID_RE.test(id)) return NONE_RUN;
  const run = await prisma.chatRun.findUnique({ where: { id }, include: { steps: true } });
  if (!run || !live(run.createdAt, now)) return NONE_RUN;
  const blink = await prisma.blink.findUnique({ where: { shortId: run.shortId } });
  if (!blink) return NONE_RUN;
  const over = new Map(run.steps.map((s) => [s.stage, s]));
  const steps = safeStageSummaries(blink).map((s): RunStep => {
    const x = over.get(s.index);
    return { number: s.index + 1, state: !x ? 'waiting' : x.txHash ? 'done' : 'skipped', txHash: x?.txHash ?? null, chainId: x?.chainId ?? s.chainId };
  });
  // The last step cannot be skipped, so it being done ends the run.
  return { state: steps.length > 0 && steps[steps.length - 1].state === 'done' ? 'done' : 'open', shortId: run.shortId, steps };
}

/** Where a reopened run goes on: the first step after everything that is over. */
export function nextStage(run: ChatRunView): number {
  const last = run.steps.reduce((m, s) => (s.state === 'waiting' ? m : s.number), 0);
  return run.state === 'open' ? last : 0;
}

/** The run page was opened. The first card an id is used with keeps it. */
export async function openRun(id: string, blink: Blink, now = Date.now()): Promise<{ createdAt: Date }> {
  await prisma.chatRun.deleteMany({ where: { createdAt: { lt: new Date(now - RUN_TTL_MS) } } });
  const run = await prisma.chatRun.upsert({ where: { id }, create: { id, shortId: blink.shortId }, update: {} });
  if (run.shortId !== blink.shortId) throw new PointsError('this run belongs to another card', 409);
  return run;
}

async function write(runId: string, steps: { stage: number; txHash: string | null; chainId: number }[]) {
  // What is written first stays: a repeated report changes nothing.
  await prisma.chatRunStep.createMany({ data: steps.map((s) => ({ runId, ...s })), skipDuplicates: true });
}

const checkStages = (stages: number[], blink: Blink) => {
  const all = safeStageSummaries(blink);
  if (!stages.length || new Set(stages).size !== stages.length || stages.some((n) => !all[n])) throw new PointsError('invalid stages');
  return all;
};

/** Steps the wallet ran in one transaction. Throws PointsError: 409 while the receipt is not final yet. */
export async function recordTransaction(id: string, blink: Blink, stages: number[], txHash: string): Promise<void> {
  checkStages(stages, blink);
  const run = await openRun(id, blink);
  const args = {
    blink, txHash, router, routerV2, stampSchemaUid,
    clientFor: (chain: number) => clientFor(chain) as unknown as ReceiptClient | undefined,
    // Not an old transaction of this card: one from this run.
    createdAt: new Date(Math.max(blink.createdAt.getTime(), run.createdAt.getTime() - CLOCK_SLACK_MS)),
  };
  if (stages.length > 1) {
    try {
      const batch = await verifyBatchExecution({ ...args, stages });
      return await write(id, batch.stages.filter((s) => s.credited).map((s) => ({ stage: s.stage, txHash: batch.txHash, chainId: batch.chainId })));
    } catch (e) {
      if (!(e instanceof NotABatchError)) throw e;
    }
  }
  const v = await verifyExecution({ ...args, stage: stages[0], ...(relayerAddress ? { sponsor: { relayer: relayerAddress, lookup: sponsoredRecord } } : {}) });
  await write(id, [{ stage: v.stage, txHash: v.txHash, chainId: v.chainId }]);
}

/** A passkey run (EntryPoint v0.9): the operation this server signed for this card, once its block is final. */
export async function recordOperation(id: string, blink: Blink, opHash: `0x${string}`): Promise<void> {
  const deps = bundlerV09Deps();
  if (!deps) throw new PointsError('passkey runs are switched off', 404);
  const run = await openRun(id, blink);
  const row = await deps.findByHash(opHash);
  if (!row || row.shortId !== blink.shortId || row.createdAt.getTime() < run.createdAt.getTime() - CLOCK_SLACK_MS) throw new PointsError('no such passkey run of this card');
  const { status } = await operationStatus(opHash, deps);
  if (status.state !== 'sealed') throw new PointsError('the result is not final yet — retry shortly', 409);
  if (!status.success) throw new PointsError('the call failed on chain');
  await write(id, [{ stage: row.stage, txHash: status.transactionHash.toLowerCase(), chainId: CHAIN_ID }]);
}

/** The runner went past a step. Only a step with one after it can be skipped. */
export async function recordSkip(id: string, blink: Blink, stage: number): Promise<void> {
  const all = checkStages([stage], blink);
  if (stage >= all.length - 1) throw new PointsError('the last step cannot be skipped');
  await openRun(id, blink);
  await write(id, [{ stage, txHash: null, chainId: all[stage].chainId }]);
}
