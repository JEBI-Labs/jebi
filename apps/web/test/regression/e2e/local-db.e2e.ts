/**
 * REGRESSION, end to end: the real route handlers, a throwaway PostgreSQL database and the public
 * GIWA Sepolia RPC (receipts, code, basefee and deposits are only READ). Converted from the audit
 * PoC test/audit/e2e/local-db.e2e.ts: every test asserts the SAFE behaviour.
 *
 *   createdb jebi_audit_web && DATABASE_URL=postgresql://…/jebi_audit_web npx prisma migrate deploy
 *   DATABASE_URL=postgresql://…/jebi_audit_web npx vitest run --config test/regression/e2e/vitest.e2e.config.mts
 *
 * It refuses to run against any database whose name does not contain "audit". The relayer and
 * paymaster keys are generated per run (never funded); nothing is ever broadcast: the one sponsored
 * send is replaced by a stub, and the paymaster's sender-code read is stubbed only for the
 * "correctly delegated sender" case.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { encodeFunctionData, parseAbi, type Hex } from 'viem';

if (!/audit/.test(process.env.DATABASE_URL ?? '')) throw new Error('set DATABASE_URL to a throwaway *audit* database');

// Configuration BEFORE any server module is imported (lib/config.ts reads it once).
Object.assign(process.env, {
  NEXT_PUBLIC_BASE_URL: 'http://localhost:3330',
  GIWA_RPC: process.env.GIWA_RPC || 'https://sepolia-rpc.giwa.io/',
  JEBI_ROUTER: '0x7E05B723abf92141474b7cF6d54c4447828c6f65',
  JEBI_RELAYER_KEY: generatePrivateKey(),
  JEBI_PAYMASTER: '0x3bbd9429295340fE252F9ceAD9aAFa4763da144a',
  JEBI_PAYMASTER_SIGNER_KEY: generatePrivateKey(),
  JEBI_SPONSOR_REQUIRE_DOJANG: 'false',
  JEBI_SPONSOR_DAILY_PER_WALLET: '3',
  JEBI_SPONSOR_COOLDOWN_SECONDS: '0',
  JEBI_RATE_LIMIT: 'false',
});

type Handler = (req: NextRequest, ctx?: never) => Promise<Response>;
let createCard: Handler, claim: Handler, points: Handler, cards: Handler, paymasterRoute: Handler, health: Handler;
let prisma: typeof import('../../../src/lib/db').prisma;
let core: typeof import('@jebi/core');
let lib: {
  submitDeps: typeof import('../../../src/lib/sponsor-deps').submitDeps;
  submitSponsored: typeof import('../../../src/lib/sponsor').submitSponsored;
  checkEligibility: typeof import('../../../src/lib/sponsor').checkEligibility;
  recordClaim: typeof import('../../../src/lib/points-ledger').recordClaim;
  userOpDeps: typeof import('../../../src/lib/paymaster-deps').userOpDeps;
  reserveSignedOp: typeof import('../../../src/lib/paymaster-deps').reserveSignedOp;
  paymasterDeposit: typeof import('../../../src/lib/paymaster-deps').paymasterDeposit;
  paymaster: typeof import('../../../src/lib/paymaster-deps').paymaster;
  handlePaymasterRpc: typeof import('../../../src/lib/erc7677').handlePaymasterRpc;
  CONFIG: typeof import('../../../src/lib/server-config').CONFIG;
};

beforeAll(async () => {
  createCard = (await import('../../../src/app/api/blinks/route')).POST as Handler;
  claim = (await import('../../../src/app/api/points/claim/route')).POST as Handler;
  points = (await import('../../../src/app/api/points/route')).GET as Handler;
  cards = (await import('../../../src/app/api/cards/route')).GET as Handler;
  paymasterRoute = (await import('../../../src/app/api/paymaster/route')).POST as Handler;
  health = (await import('../../../src/app/api/health/route')).GET as unknown as Handler;
  prisma = (await import('../../../src/lib/db')).prisma;
  core = await import('@jebi/core');
  lib = {
    ...(await import('../../../src/lib/sponsor-deps')),
    ...(await import('../../../src/lib/sponsor')),
    ...(await import('../../../src/lib/points-ledger')),
    ...(await import('../../../src/lib/paymaster-deps')),
    ...(await import('../../../src/lib/erc7677')),
    ...(await import('../../../src/lib/server-config')),
  } as typeof lib;
  // The cards the manifest's smoke transactions were made with (contracts.md "On-chain proof").
  const creator = '0x664bb672e306dc304adae5f0d0663844feb74984';
  const smoke = [
    { shortId: 'nz7bk81t', createdAt: new Date('2026-11-29T15:04:24.500Z'), params: { stages: [{ blockId: 'jebi.nft.mint', params: {} }] } },
    { shortId: 'j9xgrykz', createdAt: new Date('2026-11-29T15:04:17.027Z'), params: { stages: [{ blockId: 'jebi.eth.transfer', params: { recipient: '0x664bB672e306DC304ADAE5F0d0663844fEB74984' } }] } },
  ];
  for (const s of smoke) {
    await prisma.pointEvent.deleteMany({ where: { shortId: s.shortId } });
    await prisma.blink.deleteMany({ where: { shortId: s.shortId } });
    await prisma.blink.create({ data: { shortId: s.shortId, template: 'chain', creator, title: 'proof', description: 'proof', icon: 'http://localhost:3330/card-icon.png', params: JSON.stringify(s.params), createdAt: s.createdAt, legacy: true } });
  }
  await prisma.pointClaim.deleteMany({ where: { txHash: { in: [SMOKE_MINT, ...STRANGERS_TX] } } });
  await prisma.pointEvent.deleteMany({ where: { txHash: { in: [SMOKE_MINT, ...STRANGERS_TX] } } });
}, 60_000);

const post = (h: Handler, path: string, body: unknown, raw?: string) => h(new NextRequest(`http://localhost:3330${path}`, { method: 'POST', body: raw ?? JSON.stringify(body), headers: { 'content-type': 'application/json' } })).then(async (r) => ({ status: r.status, body: await r.json() }));
const get = (h: Handler, path: string) => h(new NextRequest(`http://localhost:3330${path}`)).then(async (r) => ({ status: r.status, body: await r.json(), text: '' }));
const rnd = () => privateKeyToAccount(generatePrivateKey());
const total = async (a: string) => (await get(points, `/api/points?account=${a}`)).body.total as number;

const WETH = '0x4200000000000000000000000000000000000006';
const execMint = (sender: string) => encodeFunctionData({
  abi: parseAbi(['function execute(address target, uint256 value, bytes data)']), functionName: 'execute',
  args: ['0xf91DF55310F03943E5aE8737D0F68Fe137819692', 0n, encodeFunctionData({ abi: parseAbi(['function mint(address to)']), functionName: 'mint', args: [sender as Hex] })],
});
const SMOKE_MINT = '0x98c044e389f00ec39b264b1cc4cf4f3205ff8c3c4661e3609d2027d224c31a14';
const DEMO = '0x0a1301df431cc9b855620149b865a3ac62d35a75';
const STRANGERS_TX = [
  '0x896ecbff1018468212abb7f87fd3ffa001630e47dd20dbff3076b1a6c782268d',
  '0x112d48b981733b94eb47247e8227a30a0f51afe3bee7eecb7fd0ad9646752a39',
];

async function signedCard(key: ReturnType<typeof rnd>, over: Record<string, unknown> = {}, stages: unknown[] = [{ blockId: 'jebi.nft.mint', params: {} }]) {
  const content = {
    template: 'chain', creator: key.address, title: 'mint', description: 'Mint one.', params: { stages },
    issuedAt: Math.floor(Date.now() / 1000), ...over,
  };
  const signature = await key.signTypedData(core.cardPublishTypedData(content as never));
  return { ...content, signature };
}

describe('REGRESSION e2e (throwaway database, real handlers, real GIWA reads)', () => {
  it('M-1 / C-2: 50 unauthenticated POST /api/blinks are refused and earn nothing; a signed card publishes and earns nothing yet', async () => {
    const lucky = rnd();
    const res = await Promise.all(Array.from({ length: 50 }, () => post(createCard, '/api/blinks', { template: 'transfer', creator: lucky.address, title: 't', description: 'd', params: { recipient: WETH } })));
    expect(res.every((r) => r.status === 400)).toBe(true);
    const chainUnsigned = await post(createCard, '/api/blinks', { template: 'chain', creator: lucky.address, title: 't', description: 'd', params: { stages: [{ blockId: 'jebi.nft.mint', params: {} }] } });
    expect(chainUnsigned).toMatchObject({ status: 400, body: { error: expect.stringMatching(/issuedAt|signature/) } });
    // Signed by someone else than `creator`.
    const forged = await signedCard(rnd(), { creator: lucky.address });
    expect((await post(createCard, '/api/blinks', forged)).status).toBe(401);
    const ok = await post(createCard, '/api/blinks', await signedCard(lucky));
    expect(ok).toMatchObject({ status: 200, body: { shortId: expect.any(String), points: { awarded: 0 } } });
    expect(await total(lucky.address.toLowerCase())).toBe(0);
    const row = await prisma.blink.findUnique({ where: { shortId: ok.body.shortId } });
    expect(row).toMatchObject({ legacy: false, contentHash: expect.stringMatching(/^0x[0-9a-f]{64}$/), signature: expect.stringMatching(/^0x/) });
  });

  it('C-2: the same signed body cannot be published twice (replay)', async () => {
    const k = rnd();
    const body = await signedCard(k);
    expect((await post(createCard, '/api/blinks', body)).status).toBe(200);
    expect((await post(createCard, '/api/blinks', body)).status).toBe(409);
  });

  it('C-1: a 2 MB body is refused before parsing (413), a javascript: icon is refused, the listing stays small', async () => {
    const big = 'A'.repeat(2_000_000);
    const res = await post(createCard, '/api/blinks', null, JSON.stringify({ template: 'chain', title: big, description: big }));
    expect(res.status).toBe(413);
    const k = rnd();
    expect((await post(createCard, '/api/blinks', await signedCard(k, { icon: 'javascript:alert(1)' }))).status).toBe(400);
    const list = await cards(new NextRequest('http://localhost:3330/api/cards?limit=1'));
    expect((await list.text()).length).toBeLessThan(20_000);
  });

  it('M-2: a stranger’s old WETH transaction claimed against a fresh card is refused', async () => {
    const attacker = rnd();
    const c = await post(createCard, '/api/blinks', await signedCard(attacker, {}, [{ blockId: 'jebi.eth.transfer', params: { recipient: WETH } }]));
    expect(c.status).toBe(200);
    const res = await post(claim, '/api/points/claim', { shortId: c.body.shortId, txHash: STRANGERS_TX[0] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/before the card was created|does not match|send ETH/);
    expect(await total(attacker.address.toLowerCase())).toBe(0);
  });

  it('smoke tx (manifest): the routed JebiNFT mint credits its card once; concurrent duplicates, replays and cross-card claims are refused', async () => {
    // Wrong card first: its own router event names nz7bk81t, not j9xgrykz.
    const wrong = await post(claim, '/api/points/claim', { shortId: 'j9xgrykz', txHash: SMOKE_MINT });
    expect(wrong.status).toBe(400);
    const res = await Promise.all(Array.from({ length: 8 }, () => post(claim, '/api/points/claim', { shortId: 'nz7bk81t', txHash: SMOKE_MINT })));
    expect(res.every((r) => r.status === 200)).toBe(true);
    const fresh = res.filter((r) => r.body.alreadyClaimed === false);
    expect(fresh.length).toBe(1);
    expect(fresh[0].body).toMatchObject({ executor: DEMO, routed: true, stage: 0 });
    expect(fresh[0].body.credited).toEqual([
      { account: DEMO, reason: 'execute', points: 10 },
      { account: '0x664bb672e306dc304adae5f0d0663844feb74984', reason: 'creator_execute', points: 5 },
    ]); // legacy card: its creation bonus was paid at creation already
    expect((await post(claim, '/api/points/claim', { shortId: 'nz7bk81t', txHash: SMOKE_MINT })).body.alreadyClaimed).toBe(true);
    expect(await post(claim, '/api/points/claim', { shortId: 'j9xgrykz', txHash: SMOKE_MINT })).toMatchObject({ status: 409 });
    expect(await prisma.pointEvent.count({ where: { txHash: SMOKE_MINT } })).toBe(2);
  });

  it('M-4: one transaction recorded concurrently against 8 cards credits exactly one of them', async () => {
    const tx = `0x${'7e'.repeat(31)}${Date.now().toString(16).slice(-2).padStart(2, '0')}`;
    await prisma.pointClaim.deleteMany({ where: { txHash: tx } });
    const creators = Array.from({ length: 8 }, () => rnd().address.toLowerCase());
    const res = await Promise.all(creators.map((creator, i) => lib.recordClaim(prisma, {
      txHash: tx, shortId: `race${i}abc`, creator, executor: DEMO, chainId: 91342, stage: 0, units: 1, free: false, legacyCard: true,
    }, lib.CONFIG.points)));
    expect(res.filter((r) => r.status === 'credited').length).toBe(1);
    expect(await prisma.pointEvent.count({ where: { txHash: tx, reason: 'creator_execute' } })).toBe(1);
  });

  it('S-2 / P-3 on PostgreSQL: concurrent reservations never pass the caps', async () => {
    const d = lib.submitDeps()!;
    const account = rnd().address.toLowerCase();
    const r = await Promise.all(Array.from({ length: 40 }, (_, i) => d.reserve({ account, nonce: String(i + 1), shortId: 'nz7bk81t', stage: 0, target: core.JEBI_NFT_ADDRESS.toLowerCase() })));
    expect(r.filter((x) => x.ok).length).toBe(3);
    expect(await prisma.sponsoredCall.count({ where: { account, kind: 'relay' } })).toBe(3);
    const sender = rnd().address.toLowerCase();
    const p = await Promise.all(Array.from({ length: 30 }, (_, i) => lib.reserveSignedOp({ sender, nonce: `0x${(BigInt(i + 1) << 64n).toString(16)}`, shortId: 'nz7bk81t', stage: 0, target: core.JEBI_NFT_ADDRESS })));
    expect(p.filter((x) => x.ok).length).toBe(lib.CONFIG.paymaster!.limits.perWalletDaily);
  });

  it('sponsor path up to the send (send stubbed, nothing broadcast): signed card → eligibility → EIP-712 → reserve → estimate → fixed gas', async () => {
    const creator = rnd();
    const c = await post(createCard, '/api/blinks', await signedCard(creator));
    const blink = (await prisma.blink.findUnique({ where: { shortId: c.body.shortId } }))!;
    const user = rnd();
    const sent: { gas: bigint; to: string }[] = [];
    const fake = `0x${generatePrivateKey().slice(2)}` as Hex; // a unique stand-in hash: nothing is broadcast
    const d = { ...lib.submitDeps()!, relayerBalance: async () => 10n ** 18n, send: async (tx: { to: string }, gas: bigint) => { sent.push({ gas, to: tx.to }); return fake; } };
    const e = await lib.checkEligibility(blink, 0, user.address, {}, d);
    expect(e).toMatchObject({ eligible: true, call: { target: core.JEBI_NFT_ADDRESS, salt: core.sponsorSalt('http://localhost:3330') } });
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    const typed = core.sponsoredCallTypedData({ card: blink.shortId, stage: 0n, account: user.address.toLowerCase() as Hex, target: e.call!.target, dataHash: e.call!.dataHash, nonce: 1n, deadline }, e.call!.salt);
    const signature = await user.signTypedData(typed);
    const out = await lib.submitSponsored(blink, { shortId: blink.shortId, stage: 0, account: user.address.toLowerCase() as Hex, nonce: '1', deadline: deadline.toString(), signature }, d);
    expect(out.txHash).toBe(fake);
    expect(sent).toEqual([{ gas: 150_000n, to: core.JEBI_NFT_ADDRESS }]); // eth_estimateGas ran for real and fit the fixed limit
    expect((await prisma.sponsoredCall.findFirst({ where: { account: user.address.toLowerCase(), kind: 'relay' } }))?.status).toBe('submitted');
  });

  it('paymaster endpoint: a hostile sender is refused through the real route (real code read on GIWA)', async () => {
    const op = (sender: string) => ({
      sender, nonce: '0x0', callData: execMint(sender),
      callGasLimit: '0x27100', verificationGasLimit: '0x1d4c0', preVerificationGas: '0x13880', maxFeePerGas: '0x1e8480', maxPriorityFeePerGas: '0xf4240',
      paymasterVerificationGasLimit: '0x186a0', paymasterPostOpGasLimit: '0x0', signature: '0x',
    });
    for (const sender of [WETH, rnd().address]) { // a contract (predeploy proxy) and a plain EOA
      const r = await post(paymasterRoute, '/api/paymaster', { jsonrpc: '2.0', id: 1, method: 'pm_getPaymasterData', params: [op(sender), core.ENTRY_POINT_V08, '0x164ce', { card: 'nz7bk81t', stage: 0 }] });
      expect(r.body.error.message).toMatch(/delegated to Simple7702Account/);
    }
  });

  it('paymaster: a correctly delegated sender (code read stubbed) is signed with the REAL basefee, deposit and database reservation', async () => {
    const sender = rnd().address;
    const deps = { ...lib.userOpDeps()!, getCode: async () => core.delegationDesignator(core.SIMPLE_7702_ACCOUNT) };
    const svc = { address: lib.paymaster!.address, sign: (h: Hex) => lib.paymaster!.signer.signMessage({ message: { raw: h } }), deps, reserve: lib.reserveSignedOp, deposit: lib.paymasterDeposit };
    const op = {
      sender, nonce: '0x0', callData: execMint(sender),
      callGasLimit: '0x27100', verificationGasLimit: '0x1d4c0', preVerificationGas: '0x13880', maxFeePerGas: '0x1e8480', maxPriorityFeePerGas: '0xf4240',
      paymasterVerificationGasLimit: '0x186a0', paymasterPostOpGasLimit: '0x0', signature: '0x',
    } as never;
    const res = await lib.handlePaymasterRpc('pm_getPaymasterData', [op, core.ENTRY_POINT_V08, '0x164ce', { card: 'nz7bk81t', stage: 0 }], svc) as { paymasterData: string };
    expect(res.paymasterData.length).toBe(2 + 128 + 130);
    expect(await prisma.sponsoredCall.count({ where: { account: sender.toLowerCase(), kind: 'userop', status: 'signed' } })).toBe(1);
  });

  it('GET /api/health reports flags and bands, never amounts or keys', async () => {
    const r = await get(health, '/api/health');
    expect(r.status).toBe(200);
    expect(r.body.features).toMatchObject({ router: true, sponsorship: true, paymaster: true, bundler: true });
    expect(['ok', 'low', 'paused', 'unknown']).toContain(r.body.paymaster.deposit);
    expect(r.body.relayer.balance).toBe('paused'); // the throwaway relayer is unfunded
    expect(JSON.stringify(r.body)).not.toMatch(/0x[0-9a-fA-F]{64}/);
  });
});

describe('GET /api/points/runs on PostgreSQL (opt-in)', () => {
  it('lists runs of the creator’s cards by other wallets, with MOI, the bonus, titles and ascending order', async () => {
    const runs = (await import('../../../src/app/api/points/runs/route')).GET as Handler;
    const creator = rnd().address; // checksummed, as a card stores what was posted
    const lower = creator.toLowerCase();
    const shortId = `r${Date.now().toString(36)}`.slice(0, 8);
    await prisma.blink.create({ data: { shortId, template: 'chain', creator, title: 'Runs probe', description: 'd', icon: 'http://localhost:3330/card-icon.png', params: JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {} }] }) } });
    const base = Date.now();
    const claimFor = (executor: string, i: number) => lib.recordClaim(prisma, {
      txHash: `0x${(base * 10 + i).toString(16).padStart(64, '0')}`, shortId, creator, executor, chainId: 91342, stage: 0, units: 1, free: false, legacyCard: false,
    }, lib.CONFIG.points, new Date(base - 60_000 + i * 1000));
    expect((await claimFor(lower, 0)).status).toBe('credited'); // a self-run: never listed
    for (const [i, e] of [rnd().address, rnd().address, rnd().address].entries()) await claimFor(e, i + 1);

    const first = await get(runs, `/api/points/runs?account=${lower}`);
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(3);
    expect(first.body.items.map((r: { moi: number; bonus: number }) => [r.moi, r.bonus])).toEqual([[25, 20], [5, 0], [5, 0]]);
    expect(first.body.items[0]).toMatchObject({ shortId, title: 'Runs probe', id: expect.stringMatching(/^0x[0-9a-f]{64}$/) });
    const times = first.body.items.map((r: { createdAt: string }) => r.createdAt);
    expect([...times].sort()).toEqual(times);

    const since = new Date(Date.parse(times[1]) - 1).toISOString();
    const later = await get(runs, `/api/points/runs?account=${lower}&since=${encodeURIComponent(since)}`);
    expect(later.body.items.map((r: { id: string }) => r.id)).toEqual(first.body.items.slice(1).map((r: { id: string }) => r.id));
    expect((await get(runs, '/api/points/runs?account=nope')).status).toBe(400);
    expect((await get(runs, `/api/points/runs?account=${lower}&after=zz!`)).status).toBe(400);
  });
});
