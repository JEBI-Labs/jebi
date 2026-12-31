/**
 * KProof requests for gated cards (docs/kproof.md). The server asks KProof's relay for a request made
 * for ONE wallet, reads the answer itself, checks it, and signs "this proof is for this wallet"; the
 * runner then sends proof and signature to JebiProofPass. A KProof proof names no wallet, so the
 * server signs only for the wallet the request was made for, never for one a caller names later.
 *
 * What the server sees: the proof, and two one-way numbers per person that become public on chain.
 * No name, birth date or address, and nothing of the answer is stored or logged.
 */
import { randomBytes } from 'node:crypto';
import { encodeFunctionData, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  BIRTH_DATE_INPUTS, CHAIN_ID, JEBI_PROOF_PASS_ADDRESS, KPROOF_VERIFIER_ABI, PROOF_GATES, PROOF_PASS_ABI,
  answerProblem, gateCircuit, gateVerifier, inputWord, passTypedData, type ProofGate,
} from '@jebi/core';
import { prisma } from './db';
import { HttpError } from './http';
import { logEvent } from './log';
import { CONFIG, giwaClient } from './server-config';

export const PROOF_ID_RE = /^[0-9a-f]{32}$/;
const RELAY_ID_RE = /^[0-9a-zA-Z-]{8,64}$/;
const REQUEST_TTL_MS = 86_400_000;
/** Time to send the transaction after the check. */
const PASS_TTL_SECONDS = 1800;
/** A proof with its inputs is about 30 KB of JSON; anything far larger is not one. */
const MAX_ANSWER_BYTES = 200_000;

export const gateBySlug = (slug: unknown): ProofGate | undefined => PROOF_GATES.find((g) => g.slug === slug);
export const proofsOn = () => !!CONFIG.kproof;

export type ProofView =
  | { state: 'waiting' | 'proving' }
  /** ready: send `tx` from any wallet; the pass goes to the wallet the request was made for. */
  | { state: 'ready'; tx: { chainId: number; to: Hex; data: Hex } }
  /** no: the person does not meet the condition. used: they already passed with another wallet. */
  | { state: 'no' | 'used' | 'cancelled' | 'expired' | 'failed' };

async function relay(path: string, init?: RequestInit): Promise<{ status: number; body: Record<string, unknown> }> {
  let res: Response;
  let raw: string;
  try {
    res = await fetch(`${CONFIG.kproof!.relayUrl}/api/v1${path}`, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) });
    raw = await res.text();
  } catch {
    throw new HttpError(502, 'KProof did not answer. Try again in a moment.');
  }
  let body: unknown = null;
  if (raw.length <= MAX_ANSWER_BYTES) try { body = JSON.parse(raw); } catch { /* reported below */ }
  if (res.status !== 404 && (!res.ok || !body || typeof body !== 'object')) {
    logEvent('kproof_relay', { path: path.split('/').slice(0, 2).join('/'), status: res.status }, 'error');
    throw new HttpError(res.status === 429 ? 429 : 502, res.status === 429 ? 'KProof is busy. Try again in a minute.' : 'KProof did not accept the request. Try again in a moment.');
  }
  return { status: res.status, body: (body ?? {}) as Record<string, unknown> };
}

/** A request for `account`, and the link that opens it in the KProof app. */
export async function createProofRequest(gate: ProofGate, account: Hex, now = Date.now()): Promise<{ id: string; link: string }> {
  await prisma.proofRequest.deleteMany({ where: { createdAt: { lt: new Date(now - REQUEST_TTL_MS) } } });
  const { body: c } = await relay('/challenge');
  if (typeof c.requestId !== 'string' || !RELAY_ID_RE.test(c.requestId) || typeof c.challenge !== 'string') throw new HttpError(502, 'KProof did not answer. Try again in a moment.');
  // The wallet is in the text the person reads in the app: a request someone else sent them shows a stranger's
  // wallet. A region question has no text of its own, so there it goes into the name of who asks.
  const wallet = `${account.slice(0, 6)}…${account.slice(-4)}`;
  const { body: r } = await relay('/proof/request', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: c.requestId, challenge: c.challenge, circuitId: gateCircuit(gate), scope: gate.scope,
      ...(gate.regions
        ? { dappName: `JEBI · 받을 지갑 ${wallet}`, inputs: { scope: gate.scope, regions: gate.regions } }
        : { dappName: 'JEBI', inputs: { scope: gate.scope, label: `${gate.appLabel} · 받을 지갑 ${wallet}`, conditions: gate.conditions } }),
    }),
  });
  if (r.requestId !== c.requestId || typeof r.deepLink !== 'string' || !/^kproof:\/\/proof-request\?data=[\w-]+$/.test(r.deepLink)) {
    logEvent('kproof_relay', { path: '/proof/request', problem: 'unexpected answer' }, 'error');
    throw new HttpError(502, 'KProof did not accept the request. Try again in a moment.');
  }
  const id = randomBytes(16).toString('hex');
  await prisma.proofRequest.create({ data: { id, relayId: c.requestId, gate: gate.slug, account: account.toLowerCase() } });
  return { id, link: r.deepLink };
}

const failed = (problem: string): ProofView => {
  logEvent('kproof_answer', { problem }, 'error');
  return { state: 'failed' };
};

/** How the request is going; once the person proved it, the transaction that records the pass. */
export async function readProofRequest(id: string, now = Date.now()): Promise<ProofView> {
  const row = PROOF_ID_RE.test(id) ? await prisma.proofRequest.findUnique({ where: { id } }) : null;
  const gate = gateBySlug(row?.gate);
  if (!row || !gate || now - row.createdAt.getTime() >= REQUEST_TTL_MS) return { state: 'expired' };
  const { status, body } = await relay(`/proof/${row.relayId}`);
  if (status === 404 || body.status === 'expired') return { state: 'expired' };
  if (body.status === 'pending') return { state: 'waiting' };
  if (body.status === 'generating') return { state: 'proving' };
  if (body.status === 'cancelled') return { state: 'cancelled' };
  if (body.status === 'error') return { state: body.errorCode === 'E2002' ? 'no' : 'failed' };
  if (body.status !== 'completed') return failed('status');

  const inputs = body.publicInputs as Hex[];
  const proof = body.proof as Hex;
  const problem = body.circuit !== gateCircuit(gate) ? 'circuit' : answerProblem(gate, inputs, proof, now);
  if (problem) return failed(problem);

  const people = [BIRTH_DATE_INPUTS.person, BIRTH_DATE_INPUTS.holder].map((at) => inputWord(inputs, at)!);
  let used: boolean[];
  try {
    used = await Promise.all(people.map((n) => giwaClient.readContract({ address: JEBI_PROOF_PASS_ADDRESS, abi: PROOF_PASS_ABI, functionName: 'used', args: [gate.id, n] })));
  } catch {
    throw new HttpError(503, 'GIWA did not answer. Try again in a moment.');
  }
  if (used.some(Boolean)) return { state: 'used' };
  // The contract checks the proof again; checking here first saves the runner a transaction that would fail.
  const valid = await giwaClient.readContract({ address: gateVerifier(gate), abi: KPROOF_VERIFIER_ABI, functionName: 'verify', args: [proof, inputs] }).catch(() => false);
  if (!valid) return failed('proof');

  const account = row.account as Hex;
  const deadline = BigInt(Math.floor(now / 1000) + PASS_TTL_SECONDS);
  const signature = await privateKeyToAccount(CONFIG.kproof!.signerKey).signTypedData(passTypedData({ gate: gate.id, account, inputs, deadline }));
  const data = encodeFunctionData({ abi: PROOF_PASS_ABI, functionName: 'pass', args: [gate.id, account, proof, inputs, deadline, signature] });
  return { state: 'ready', tx: { chainId: CHAIN_ID, to: JEBI_PROOF_PASS_ADDRESS, data } };
}
