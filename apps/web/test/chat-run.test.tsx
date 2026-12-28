// @vitest-environment jsdom
/** Runs started from a chat (lib/chat-run.ts, /api/chat-runs, the signing page): what is written, and only when proven. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { CallGetResponse } from '@jebi/core';

const TO = '0x18c9bC617aE03be5D877e49598c1485AE28EaC18';
const RUN = 'a'.repeat(32), TX = `0x${'b'.repeat(64)}`, OP = `0x${'d'.repeat(64)}`;
type Step = { runId: string; stage: number; txHash: string | null; chainId: number };
const db = vi.hoisted(() => ({ card: null as Record<string, unknown> | null, runs: new Map<string, { id: string; shortId: string; createdAt: Date }>(), steps: [] as unknown[] }));
const chain = vi.hoisted(() => ({ verify: vi.fn(), batch: vi.fn(), op: vi.fn(), row: vi.fn() }));
vi.mock('../src/lib/db', () => ({ prisma: {
  blink: { findUnique: async ({ where }: { where: { shortId: string } }) => (db.card?.shortId === where.shortId ? db.card : null) },
  chatRun: {
    deleteMany: async ({ where }: { where: { createdAt: { lt: Date } } }) => { for (const [k, r] of db.runs) if (r.createdAt < where.createdAt.lt) db.runs.delete(k); },
    upsert: async ({ create }: { create: { id: string; shortId: string } }) => { if (!db.runs.has(create.id)) db.runs.set(create.id, { ...create, createdAt: new Date() }); return db.runs.get(create.id); },
    findUnique: async ({ where }: { where: { id: string } }) => { const r = db.runs.get(where.id); return r ? { ...r, steps: (db.steps as Step[]).filter((s) => s.runId === where.id) } : null; },
  },
  chatRunStep: { createMany: async ({ data }: { data: Step[] }) => { for (const d of data) if (!(db.steps as Step[]).some((s) => s.runId === d.runId && s.stage === d.stage)) db.steps.push(d); } },
} }));
vi.mock('../src/lib/points', async (orig) => ({ ...(await orig<object>()), verifyExecution: chain.verify, verifyBatchExecution: chain.batch }));
vi.mock('../src/lib/bundler-v09', async (orig) => ({ ...(await orig<object>()), operationStatus: chain.op }));
vi.mock('../src/lib/paymaster-v09-deps', () => ({ bundlerV09Deps: () => ({ findByHash: chain.row }) }));

const { POST } = await import('../src/app/api/chat-runs/route');
const { readRun, nextStage, RUN_TTL_MS } = await import('../src/lib/chat-run');
const { NotABatchError, PointsError } = await import('../src/lib/points');
const { reportStep } = await import('../src/app/b/[shortId]/run/report');
const { amountInput } = await import('../src/app/b/[shortId]/run/RunClient');
const { toGetResponse } = await import('../src/lib/call-logic');
const { baseUrl } = await import('../src/lib/server-config');

let ip = 0;
const post = async (body: unknown) => {
  const res = await POST(new NextRequest('https://jebi.app/api/chat-runs', { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': `10.7.0.${++ip}` } }));
  return { status: res.status, body: await res.json() };
};
const base = { run: RUN, card: 'k3v9x2qa' };

beforeEach(() => {
  db.runs.clear(); db.steps.length = 0;
  for (const f of Object.values(chain)) f.mockReset();
  db.card = {
    id: 'c1', shortId: 'k3v9x2qa', template: 'chain', creator: '0x664bb672e306dc304adae5f0d0663844feb74984', title: 'T', description: 'D', icon: '', legacy: false, deletedAt: null, createdAt: new Date('2026-12-01T00:00:00Z'),
    params: JSON.stringify({ stages: [{ blockId: 'jebi.eth.transfer', params: { recipient: TO } }, { blockId: 'jebi.nft.mint', params: {} }, { blockId: 'jebi.nft.mint', params: {} }] }),
  };
});

describe('POST /api/chat-runs', () => {
  it('refuses malformed reports', async () => {
    for (const b of [{ ...base, run: 'A'.repeat(32) }, { ...base, card: '../x' }, { ...base, txHash: TX }, { ...base, stages: [0] }, { ...base, txHash: 'x', stages: [0] }, { ...base, txHash: TX, stages: ['0'] },
      { ...base, txHash: TX, stages: [0], skipped: 0 }, { ...base, note: 'hi' }, { ...base, skipped: -1 }, { ...base, opHash: '0x1' }]) expect((await post(b)).status, JSON.stringify(b)).toBe(400);
    expect((await post({ ...base, card: 'nope1234' })).status).toBe(404);
    db.card!.deletedAt = new Date();
    expect((await post(base)).status).toBe(404);
    expect(db.runs.size).toBe(0);
  });

  it('writes a step only after the chain check, for this run\'s own time, and keeps the first', async () => {
    expect((await post(base)).status).toBe(200);
    expect(await readRun(RUN)).toMatchObject({ state: 'open', shortId: 'k3v9x2qa' });
    chain.verify.mockRejectedValueOnce(new PointsError('not yet', 409));
    expect((await post({ ...base, txHash: TX, stages: [0] })).status).toBe(409);
    chain.verify.mockRejectedValueOnce(new PointsError('transaction does not match this card'));
    expect((await post({ ...base, txHash: TX, stages: [0] })).status).toBe(400);
    expect(db.steps).toHaveLength(0);
    chain.verify.mockResolvedValue({ txHash: TX, stage: 0, chainId: 91342 });
    expect((await post({ ...base, txHash: TX, stages: [0] })).status).toBe(200);
    const args = chain.verify.mock.calls.at(-1)![0];
    expect(args.stage).toBe(0);
    expect(Date.now() - args.createdAt.getTime()).toBeLessThan(130_000);
    chain.verify.mockResolvedValue({ txHash: OP, stage: 0, chainId: 91342 });
    await post({ ...base, txHash: OP, stages: [0] });
    const run = await readRun(RUN);
    expect(run.steps[0]).toEqual({ number: 1, state: 'done', txHash: TX, chainId: 91342 });
    expect(nextStage(run)).toBe(1);
  });

  it('takes a batch, writing only the steps it proves', async () => {
    chain.batch.mockResolvedValue({ txHash: TX, chainId: 91342, stages: [{ stage: 0, credited: true }, { stage: 1, credited: false }, { stage: 2, credited: true }] });
    expect((await post({ ...base, txHash: TX, stages: [0, 1, 2] })).status).toBe(200);
    expect((await readRun(RUN)).steps.map((s) => s.state)).toEqual(['done', 'waiting', 'done']);
    db.steps.length = 0;
    chain.batch.mockRejectedValue(new NotABatchError('plain'));
    chain.verify.mockResolvedValue({ txHash: TX, stage: 0, chainId: 91342 });
    expect((await post({ ...base, txHash: TX, stages: [0, 1] })).status).toBe(200);
    expect(db.steps).toHaveLength(1);
    expect((await post({ ...base, txHash: TX, stages: [0, 0] })).status).toBe(400);
    expect((await post({ ...base, txHash: TX, stages: [9] })).status).toBe(400);
  });

  it('records skips except of the last step, and ends with the last step', async () => {
    expect((await post({ ...base, skipped: 0 })).status).toBe(200);
    expect((await post({ ...base, skipped: 2 })).status).toBe(400);
    chain.verify.mockResolvedValue({ txHash: TX, stage: 2, chainId: 91342 });
    await post({ ...base, txHash: TX, stages: [2] });
    const run = await readRun(RUN);
    expect(run).toMatchObject({ state: 'done', steps: [{ state: 'skipped', txHash: null }, { state: 'waiting' }, { state: 'done' }] });
    expect(nextStage(run)).toBe(0);
  });

  it('records a passkey run from its final block, only for its own card', async () => {
    const row = { shortId: 'k3v9x2qa', stage: 0, createdAt: new Date() };
    for (const bad of [null, { ...row, shortId: 'other123' }, { ...row, createdAt: new Date(Date.now() - 600_000) }]) {
      chain.row.mockResolvedValue(bad);
      expect((await post({ ...base, opHash: OP })).status).toBe(400);
    }
    chain.row.mockResolvedValue(row);
    chain.op.mockResolvedValue({ status: { state: 'preconfirmed' } });
    expect((await post({ ...base, opHash: OP })).status).toBe(409);
    chain.op.mockResolvedValue({ status: { state: 'sealed', success: false, transactionHash: TX } });
    expect((await post({ ...base, opHash: OP })).status).toBe(400);
    expect(db.steps).toHaveLength(0);
    chain.op.mockResolvedValue({ status: { state: 'sealed', success: true, transactionHash: TX } });
    expect((await post({ ...base, opHash: OP })).status).toBe(200);
    expect((await readRun(RUN)).steps[0]).toMatchObject({ state: 'done', txHash: TX });
  });

  it('keeps an id with its first card, and forgets runs after a day', async () => {
    await post(base);
    db.card = { ...db.card!, shortId: 'second22' };
    expect((await post({ ...base, card: 'second22' })).status).toBe(409);
    expect((await readRun(RUN, Date.now() + RUN_TTL_MS + 1)).state).toBe('none');
    expect((await readRun('zz')).state).toBe('none');
  });
});

describe('the signing page', () => {
  it('reports until the server has it, and stops on a refusal', async () => {
    const sleep = async () => {};
    const answers = [409, 500, 429, 200];
    const f = vi.fn(async () => new Response('{}', { status: answers.shift() ?? 200 }));
    expect(await reportStep(RUN, 'k3v9x2qa', { txHash: TX, stages: [0] }, f as never, sleep)).toBe(true);
    expect(f).toHaveBeenCalledTimes(4);
    const no = vi.fn(async () => new Response('{}', { status: 400 }));
    expect(await reportStep(RUN, 'k3v9x2qa', {}, no as never, sleep)).toBe(false);
    expect(no).toHaveBeenCalledTimes(1);
    const never = vi.fn(async () => { throw new Error('offline'); });
    expect(await reportStep(RUN, 'k3v9x2qa', {}, never as never, sleep)).toBe(false);
  });

  it('fills in the one amount of the first step', () => {
    const at = (stage: number) => toGetResponse(db.card as never, { baseUrl, dojang: { verified: true, source: 'giwa' }, stage } as never) as CallGetResponse;
    expect(amountInput(at(0))).toEqual({ key: '0:amount', unit: 'ETH' });
    expect(amountInput(at(1))).toBeNull();
  });
});
