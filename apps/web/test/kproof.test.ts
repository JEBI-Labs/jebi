/** KProof requests (lib/kproof.ts, /api/proofs): one wallet per request, and a signature only for an answer that fits. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { decodeFunctionData, hexToBytes, keccak256, numberToHex, toHex, verifyTypedData, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ADULT_GATE, JEBI_PROOF_PASS_ADDRESS, KPROOF, PROOF_PASS_ABI, YONGSAN_GATE, conditionsHash, regionsHash, gateScopeHash, passTypedData } from '@jebi/core';

const KEY = `0x${'11'.repeat(32)}` as Hex;
const ALICE = '0x18c9bC617aE03be5D877e49598c1485AE28EaC18';
type Row = { id: string; relayId: string; gate: string; account: string; createdAt: Date };
const db = vi.hoisted(() => ({ rows: [] as unknown[] }));
const chain = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../src/lib/db', () => ({ prisma: { proofRequest: {
  deleteMany: async ({ where }: { where: { createdAt: { lt: Date } } }) => { db.rows = (db.rows as Row[]).filter((r) => r.createdAt >= where.createdAt.lt); },
  create: async ({ data }: { data: Omit<Row, 'createdAt'> }) => { db.rows.push({ createdAt: new Date(), ...data }); },
  findUnique: async ({ where }: { where: { id: string } }) => (db.rows as Row[]).find((r) => r.id === where.id) ?? null,
} } }));
vi.mock('../src/lib/server-config', async (orig) => {
  const m = await orig<typeof import('../src/lib/server-config')>();
  m.CONFIG.kproof = { signerKey: `0x${'11'.repeat(32)}`, relayUrl: 'https://relay.test' };
  return { ...m, giwaClient: { readContract: chain.read } };
});
const { POST } = await import('../src/app/api/proofs/route');
const { GET } = await import('../src/app/api/proofs/[id]/route');
const { CONFIG } = await import('../src/lib/server-config');
const { loadConfig, featureFlags } = await import('../src/lib/config');

const relay = { status: {} as Record<string, unknown>, code: 200, sent: [] as { inputs: { label: string } }[] };
const LINK = 'kproof://proof-request?data=eyJhIjoxfQ';
let link = LINK, ip = 0;
vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
  const path = String(url).replace('https://relay.test/api/v1', '');
  const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  if (path === '/challenge') return reply({ requestId: 'relay-id-0001', challenge: '0xabc', expiresAt: 1 });
  if (path === '/proof/request') { relay.sent.push(JSON.parse(String(init!.body))); return reply({ requestId: 'relay-id-0001', deepLink: link, status: 'pending' }, 201); }
  if (path === '/proof/relay-id-0001') return reply(relay.status, relay.code);
  throw new Error(`unexpected ${url}`);
});
const post = async (body: unknown) => {
  const r = await POST(new NextRequest('https://jebi.app/api/proofs', { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': `10.8.0.${++ip}` } }));
  return { status: r.status, body: await r.json() };
};
const get = async (id: string) => {
  const r = await GET(new NextRequest(`https://jebi.app/api/proofs/${id}`), { params: Promise.resolve({ id }) });
  return { status: r.status, body: await r.json() };
};
const spread = (w: Hex) => [...hexToBytes(w)].map((b) => numberToHex(b, { size: 32 }));
const today = () => Number(new Date(Date.now() + 32_400_000).toISOString().slice(0, 10).replace(/-/g, ''));
const inputs = (question = conditionsHash(ADULT_GATE.conditions)) => [
  ...spread(gateScopeHash(ADULT_GATE)), ...spread(keccak256('0x01')), ...spread(question), ...spread(keccak256('0x02')), numberToHex(today(), { size: 32 }), KPROOF.statusKey,
];
const done = (over = {}) => ({ status: 'completed', circuit: KPROOF.birthDateCircuit, proof: '0x600d', publicInputs: inputs(), ...over });
const ask = async () => (await post({ gate: ADULT_GATE.slug, account: ALICE })).body.id as string;

beforeEach(() => {
  db.rows = []; relay.sent.length = 0; relay.status = { status: 'pending' }; relay.code = 200; link = LINK;
  chain.read.mockReset().mockImplementation(async ({ functionName }) => functionName === 'verify');
});

describe('POST /api/proofs', () => {
  it('asks KProof one fixed question and names the wallet in the app', async () => {
    const r = await post({ gate: ADULT_GATE.slug, account: ALICE });
    expect(r).toMatchObject({ status: 201, body: { link: LINK } });
    expect(r.body.id).toMatch(/^[0-9a-f]{32}$/);
    expect(relay.sent[0]).toMatchObject({ circuitId: 'mdl_kr_age', scope: ADULT_GATE.scope, dappName: 'JEBI', inputs: { conditions: ADULT_GATE.conditions, label: 'JEBI 성인 확인 · 받을 지갑 0x18c9…aC18' } });
    expect([...relay.sent[0].inputs.label].length).toBeLessThanOrEqual(80);
    expect((db.rows as Row[])[0]).toMatchObject({ relayId: 'relay-id-0001', account: ALICE.toLowerCase(), gate: ADULT_GATE.slug });
  });
  it('refuses bad input, an unexpected link, and everything while switched off', async () => {
    for (const b of [{}, null, { gate: 'x', account: ALICE }, { gate: ADULT_GATE.slug }, { gate: ADULT_GATE.slug, account: '0x12' }]) expect((await post(b)).status).toBe(400);
    link = 'javascript:alert(1)';
    expect((await post({ gate: ADULT_GATE.slug, account: ALICE })).status).toBe(502);
    expect(db.rows).toHaveLength(0);
    const on = CONFIG.kproof;
    CONFIG.kproof = undefined;
    expect((await post({ gate: ADULT_GATE.slug, account: ALICE })).status).toBe(503);
    expect((await get('a'.repeat(32))).status).toBe(503);
    CONFIG.kproof = on;
  });
});

describe('GET /api/proofs/{id}', () => {
  it('follows the request', async () => {
    const id = await ask();
    for (const [status, state] of [['pending', 'waiting'], ['generating', 'proving'], ['cancelled', 'cancelled'], ['expired', 'expired'], ['error', 'failed'], ['odd', 'failed']]) {
      relay.status = { status };
      expect((await get(id)).body).toEqual({ state });
    }
    relay.status = { status: 'error', errorCode: 'E2002' };
    expect((await get(id)).body).toEqual({ state: 'no' });
    relay.code = 404;
    expect((await get(id)).body).toEqual({ state: 'expired' });
    relay.code = 500;
    expect((await get(id)).status).toBe(502);
    expect((await get('b'.repeat(32))).body).toEqual({ state: 'expired' });
    expect((await get('../x')).status).toBe(400);
  });
  it('signs a proven answer for the wallet of the request', async () => {
    const id = await ask();
    relay.status = done();
    const { body } = await get(id);
    expect(body).toMatchObject({ state: 'ready', tx: { chainId: 91342, to: JEBI_PROOF_PASS_ADDRESS } });
    const { functionName, args } = decodeFunctionData({ abi: PROOF_PASS_ABI, data: body.tx.data });
    expect(functionName).toBe('pass');
    const [gate, account, proof, sent, deadline, signature] = args as unknown as [Hex, Hex, Hex, Hex[], bigint, Hex];
    expect([gate, account.toLowerCase(), proof, sent]).toEqual([ADULT_GATE.id, ALICE.toLowerCase(), '0x600d', inputs()]);
    expect(Number(deadline) - Date.now() / 1000).toBeGreaterThan(1700);
    expect(await verifyTypedData({ address: privateKeyToAccount(KEY).address, signature, ...passTypedData({ gate, account, inputs: sent, deadline }) })).toBe(true);
  });
  it('signs nothing for a wrong, refused or reused proof', async () => {
    const id = await ask();
    for (const bad of [{ circuit: 'mdl_kr_region' }, { publicInputs: inputs(keccak256(toHex('another question'))) }, { publicInputs: undefined }, { proof: 1 }]) {
      relay.status = done(bad);
      expect((await get(id)).body, JSON.stringify(Object.keys(bad))).toEqual({ state: 'failed' });
    }
    relay.status = done();
    chain.read.mockImplementation(async ({ functionName }) => { if (functionName === 'verify') throw new Error('SumcheckFailed'); return false; });
    expect((await get(id)).body).toEqual({ state: 'failed' });
    chain.read.mockImplementation(async () => true);
    expect((await get(id)).body).toEqual({ state: 'used' });
    chain.read.mockImplementation(async () => { throw new Error('rpc'); });
    expect((await get(id)).status).toBe(503);
  });
});

describe('a region gate', () => {
  it('asks the region circuit, names the wallet, and checks with its own verifier', async () => {
    const id = (await post({ gate: YONGSAN_GATE.slug, account: ALICE })).body.id as string;
    expect(relay.sent[0]).toMatchObject({ circuitId: 'mdl_kr_region', scope: 'jebi.app/yongsan', dappName: 'JEBI · 받을 지갑 0x18c9…aC18', inputs: { scope: 'jebi.app/yongsan', regions: [{ area: '서울특별시 용산구' }] } });
    const publicInputs = [...spread(gateScopeHash(YONGSAN_GATE)), ...spread(keccak256('0x01')), ...spread(regionsHash(YONGSAN_GATE.regions!)), ...spread(keccak256('0x02')), numberToHex(today(), { size: 32 }), KPROOF.statusKey];
    relay.status = done({ publicInputs }); // the right numbers from the wrong circuit
    expect((await get(id)).body).toEqual({ state: 'failed' });
    relay.status = done({ circuit: 'mdl_kr_region', publicInputs });
    expect((await get(id)).body).toMatchObject({ state: 'ready' });
    expect(chain.read.mock.calls.find(([c]) => c.functionName === 'verify')![0].address).toBe(KPROOF.regionVerifier);
  });
});

it('configuration: off without a key, off with a bad one', () => {
  expect(featureFlags(loadConfig({})).kproof).toBe(false);
  expect(loadConfig({ JEBI_KPROOF_SIGNER_KEY: KEY }).kproof).toEqual({ signerKey: KEY, relayUrl: KPROOF.relayUrl });
  for (const env of [{ JEBI_KPROOF_SIGNER_KEY: '0x12' }, { JEBI_KPROOF_SIGNER_KEY: KEY, JEBI_KPROOF_RELAY_URL: 'http://evil.test' }]) {
    const c = loadConfig(env as Record<string, string>);
    expect(c.kproof).toBeUndefined();
    expect(JSON.stringify(c.problems)).toContain("kproof");
    expect(JSON.stringify(c.problems)).not.toContain(KEY);
  }
});
