/**
 * "Continue with a passkey" end to end: Chromium with a virtual authenticator, the production build of
 * the site with its real /api/paymaster/v09 and /api/bundler/v09 routes, a throwaway PostgreSQL
 * database and a LOCAL FORK of GIWA Sepolia. Nothing reaches the public chain or the public bundler.
 *
 *   createdb jebi_audit_passkey && DATABASE_URL=postgresql://…/jebi_audit_passkey npx prisma migrate deploy
 *   pnpm --filter @jebi/contracts build
 *   NEXT_PUBLIC_BASE_URL=http://localhost:3392 NEXT_PUBLIC_GIWA_RPC=http://127.0.0.1:8697 pnpm --filter web build
 *   ANVIL=/path/to/anvil PLAYWRIGHT=/path/to/node_modules/playwright DATABASE_URL=postgresql://…/jebi_audit_passkey \
 *     npx vitest run --config test/regression/e2e/vitest.e2e.config.mts test/regression/e2e/passkey-browser.e2e.ts
 *
 * SHOTS=/dir saves a screenshot per step. All keys are made per run.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { createPublicClient, createTestClient, createWalletClient, http, numberToHex, parseAbi, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { CHAIN_ID, ENTRY_POINT_ABI, ENTRY_POINT_V09, giwaSepolia, JEBI_NFT_ADDRESS, packUserOp, userOpHashV09, type RpcUserOperation } from '@jebi/core';

if (!/audit/.test(process.env.DATABASE_URL ?? '')) throw new Error('set DATABASE_URL to a throwaway *audit* database');
if (!process.env.ANVIL || !process.env.PLAYWRIGHT) throw new Error('set ANVIL and PLAYWRIGHT');

const WEB = join(__dirname, '../../..');
const ROOT = join(WEB, '../..');
const RPC = 'http://127.0.0.1:8697';
const SITE = 3392;
const signerKey = generatePrivateKey();
const operator = privateKeyToAccount(generatePrivateKey());
const chain = { ...giwaSepolia, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC, { timeout: 60_000 }) });
const anvilRpc = createTestClient({ chain, mode: 'anvil', transport: http(RPC, { timeout: 60_000 }) });
const wallet = createWalletClient({ account: operator, chain, transport: http(RPC, { timeout: 60_000 }) });
const prisma = new PrismaClient();
const children: ChildProcess[] = [];
let bundler: Server, paymaster: Hex;
/* eslint-disable @typescript-eslint/no-explicit-any -- playwright is not a dependency of this package */
let browser: any, page: any, cdp: any, authenticatorId: string;

/** What the stand-in bundler does with the next send. */
let mode: 'normal' | 'drop-answer' | 'refuse' | 'hold' = 'normal';
let release: (() => Promise<void>) | undefined;
const sent: RpcUserOperation[] = [];

async function standInBundler(method: string, params: unknown[]): Promise<unknown> {
  if (method === 'rundler_maxPriorityFeePerGas') return '0x186a0';
  if (method === 'eth_estimateUserOperationGas') return { preVerificationGas: numberToHex(62_500n), verificationGasLimit: numberToHex(350_640n), callGasLimit: numberToHex(80_000n), paymasterVerificationGasLimit: null };
  if (method !== 'eth_sendUserOperation') throw new Error(`unexpected ${method}`);
  if (mode === 'refuse') throw new Error('AA00 not today');
  const op = params[0] as RpcUserOperation;
  const call = { address: ENTRY_POINT_V09, abi: ENTRY_POINT_ABI, functionName: 'handleOps', args: [[packUserOp(op)], operator.address], gas: 2_000_000n } as const;
  await pub.simulateContract({ ...call, account: operator });
  sent.push(op);
  const mine = async () => { await pub.waitForTransactionReceipt({ hash: await wallet.writeContract(call) }); };
  if (mode === 'hold') release = mine;
  else await mine();
  return userOpHashV09(op, CHAIN_ID);
}

async function startSite(port: number, env: Record<string, string>) {
  children.push(spawn(join(WEB, 'node_modules/.bin/next'), ['start', '-p', String(port)], {
    cwd: WEB, stdio: 'ignore', env: {
      ...process.env, NODE_ENV: 'production', NEXT_PUBLIC_BASE_URL: `http://localhost:${SITE}`, GIWA_RPC: RPC, AMMORA_REFRESH_MINUTES: '0', JEBI_RATE_LIMIT_WRITE_PER_MIN: '200',
      JEBI_PASSKEY: 'true', JEBI_PAYMASTER_V09: paymaster, JEBI_PAYMASTER_V09_SIGNER_KEY: signerKey,
      JEBI_PAYMASTER_V09_DAILY_NEW_ACCOUNTS: '2', JEBI_BUNDLER_V09_URL: 'http://127.0.0.1:8698/', ...env,
    },
  }));
  for (let i = 0; ; i++) {
    try { return void (await (await fetch(`http://localhost:${port}/api/health`)).json()); } catch (e) { if (i > 40) throw e; await new Promise((r) => setTimeout(r, 500)); }
  }
}

const at = (state: string) => page.waitForSelector(`[data-testid=passkey-sheet][data-state=${state}]`, { timeout: 40_000 });
const press = (id: string) => page.click(`[data-testid=${id}]`);
const account = async () => (await page.textContent('[data-testid=passkey-account] a')) as Hex;
const words = () => page.textContent('[data-testid=passkey-sheet]') as Promise<string>;
const openCard = async (port = SITE) => { await page.goto(`http://localhost:${port}/b/passmint`); await press('passkey-open'); };
const shot = async (name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: join(process.env.SHOTS, `real-${name}.png`) }); } };
const minted = (a: Hex) => pub.readContract({ address: JEBI_NFT_ADDRESS, abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [a] });
/** The authenticator's own signature counters, one per passkey. */
const signatures = async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials.map((c: any) => c.signCount) as number[];

beforeAll(async () => {
  children.push(spawn(process.env.ANVIL!, ['--fork-url', process.env.FORK_RPC ?? 'https://sepolia-rpc.giwa.io', '--chain-id', String(CHAIN_ID), '--port', '8697', '--network', 'optimism', '--block-time', '1'], { stdio: 'ignore' }));
  for (let i = 0; ; i++) {
    try { await pub.getBlockNumber(); break; } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 1000)); }
  }
  const file = join(mkdtempSync(join(tmpdir(), 'jebi-passkey-')), 'txs.json');
  execFileSync(join(ROOT, 'node_modules/.pnpm/node_modules/.bin/vite-node'), ['contracts/scripts/paymaster-v09.ts', `--json=${file}`], { cwd: ROOT, env: { ...process.env, GIWA_RPC: RPC, PAYMASTER_V09_SIGNER: privateKeyToAccount(signerKey).address }, stdio: 'pipe' });
  const txs = JSON.parse(readFileSync(file, 'utf8')) as { label: string; from: Hex; to: Hex; value: Hex; data: Hex; gas: Hex }[];
  paymaster = /0x[0-9a-fA-F]{40}/.exec(txs[0].label)![0] as Hex;
  await anvilRpc.impersonateAccount({ address: txs[0].from });
  for (const { label: _label, ...tx } of txs) {
    const hash = await pub.request({ method: 'eth_sendTransaction', params: [{ ...tx, maxFeePerGas: '0x1e8480', maxPriorityFeePerGas: '0xf4240' }] } as never) as Hex;
    expect((await pub.waitForTransactionReceipt({ hash })).status).toBe('success');
  }
  await anvilRpc.setBalance({ address: operator.address, value: 10n ** 18n });

  bundler = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; }).on('end', async () => {
      const { id, method, params } = JSON.parse(raw);
      const body = await standInBundler(method, params).then((result) => ({ result }), (e: Error) => ({ error: { code: -32500, message: e.message } }));
      if (mode === 'drop-answer' && method === 'eth_sendUserOperation') { req.socket.destroy(); return; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id, ...body }));
    });
  }).listen(8698, '127.0.0.1');

  await prisma.sponsoredCall.deleteMany({});
  await prisma.pointClaim.deleteMany({});
  await prisma.blink.deleteMany({ where: { shortId: 'passmint' } });
  await prisma.blink.create({ data: { shortId: 'passmint', template: 'chain', creator: '0x664bb672e306dc304adae5f0d0663844feb74984', title: 'Free GOURD NFT', description: 'Mint one free GOURD on the GIWA testnet.', icon: `http://localhost:${SITE}/img/cards/mint.jpg`, params: JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {} }] }), legacy: true, createdAt: new Date(Date.now() - 86_400_000) } });
  await startSite(SITE, {});
  await startSite(SITE + 1, { JEBI_PAYMASTER_V09_REQUIRE_DOJANG: 'true' });
  await startSite(SITE + 2, { JEBI_PASSKEY: '' });

  browser = await createRequire(import.meta.url)(process.env.PLAYWRIGHT!).chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page = await context.newPage();
  cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  ({ authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } }));
}, 240_000);

afterAll(async () => {
  await browser?.close();
  bundler?.close();
  children.forEach((c) => c.kill());
  await prisma.$disconnect();
});

let first: Hex;

it('while JEBI pays only for Dojang-verified accounts, it says so before a passkey is made', async () => {
  await openCard(SITE + 1);
  await at('paused');
  expect(await words()).toMatch(/only for accounts verified with Dojang.*with a wallet/);
  await shot('dojang-required');
  expect(await signatures()).toEqual([]);
});

it('with the flag off the page has no trace of it', async () => {
  const html = await (await fetch(`http://localhost:${SITE + 2}/b/passmint`)).text();
  expect(html).toContain('Free GOURD NFT');
  expect(html).not.toMatch(/passkey/i);
});

it('create, then run: the account is made by the same operation, for nothing', async () => {
  await openCard();
  await at('start');
  await press('passkey-create');
  await at('review');
  first = await account();
  expect(await words()).toContain('Your new account, created by this run');
  expect(await pub.getCode({ address: first })).toBeUndefined();
  await shot('review');
  const [before] = await signatures();
  await press('passkey-run');
  await at('done');
  await shot('done');
  expect((await signatures())[0] - before).toBe(1);
  expect(await minted(first)).toBe(1n);
  expect(await pub.getBalance({ address: first })).toBe(0n);
  expect(await pub.getCode({ address: first })).toMatch(/^0x363d3d37/);
  const row = await prisma.sponsoredCall.findFirst({ where: { account: first.toLowerCase() } });
  expect(row).toMatchObject({ kind: 'userop09-new', status: 'mined', shortId: 'passmint' });
  expect(row!.userOpHash).toBe(userOpHashV09(sent[0], CHAIN_ID));
});

it('the run earns no points, whoever claims it', async () => {
  const txHash = ((await page.getAttribute('[data-testid=passkey-tx]', 'href')) as string).split('/').pop()!;
  for (const body of [{ shortId: 'passmint', txHash }, { shortId: 'passmint', txHash, stage: 0 }, { shortId: 'passmint', txHash, stages: [0] }]) {
    const res = await fetch(`http://localhost:${SITE}/api/points/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/do not earn points/);
  }
  expect(await prisma.pointClaim.count()).toBe(0);
  expect(await prisma.pointEvent.count({ where: { txHash } })).toBe(0);
});

it('cleared storage: the passkey alone finds the same account; a held result survives a reload and a lost answer', async () => {
  await page.evaluate(() => localStorage.clear());
  await openCard();
  await at('start');
  await press('passkey-find');
  await at('review');
  expect(await account()).toBe(first);
  expect(await words()).not.toContain('new account');
  mode = 'hold';
  await press('passkey-run');
  await at('waiting');
  const count = sent.length;
  await openCard();
  await at('waiting');
  expect(await words()).not.toMatch(/Run with passkey/);
  await release!();
  mode = 'normal';
  await at('done');
  expect(sent).toHaveLength(count);
  expect(await minted(first)).toBe(2n);
});

it('the daily limit of the account', async () => {
  await openCard();
  await at('review');
  await press('passkey-run');
  await at('limit');
  expect(await words()).toMatch(/This account has used its free runs for today/);
  await shot('limit-account');
});

it('a refusal ends the run; a second account; then the limit of new accounts', async () => {
  await openCard();
  await at('review');
  await page.click('text=Use another passkey');
  await press('passkey-create');
  await at('review');
  const second = await account();
  expect(second).not.toBe(first);
  mode = 'refuse';
  await press('passkey-run');
  await at('failed');
  expect(await words()).toMatch(/could not send this run/);
  expect(await minted(second)).toBe(0n);
  mode = 'normal';
  // The refused attempt used the second slot for new accounts (JEBI_PAYMASTER_V09_DAILY_NEW_ACCOUNTS=2).
  await press('passkey-restart');
  await at('review');
  await press('passkey-run');
  await at('limit');
  expect(await words()).toMatch(/as many new accounts as it can today/);
  await shot('limit-new-accounts');
  await prisma.sponsoredCall.deleteMany({ where: { account: first.toLowerCase() } });
  mode = 'drop-answer';
  await openCard();
  await at('review');
  await press('passkey-run');
  await at('done');
  mode = 'normal';
  expect(await minted(second)).toBe(1n);
});

it('a run started in a chat: the signing page offers the passkey, and the chat gets the result', async () => {
  await prisma.sponsoredCall.deleteMany({});
  const run = 'e'.repeat(32);
  const ask = async (name: string, args: unknown) => {
    const res = await fetch(`http://localhost:${SITE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    const text = await res.text();
    return JSON.parse(text.includes('data: ') ? text.split('data: ')[1].split('\n')[0] : text).result.structuredContent;
  };
  expect(await ask('show_card', { card: 'passmint' })).toMatchObject({ passkey: true, firstAmount: null });
  expect(await ask('run_result', { run })).toMatchObject({ state: 'none' });
  await page.goto(`http://localhost:${SITE}/b/passmint/run?r=${run}`);
  await shot('chat-sign');
  await press('passkey-open');
  await at('review');
  await press('passkey-run');
  await at('done');
  const txHash = ((await page.getAttribute('[data-testid=passkey-tx]', 'href')) as string).split('/').pop()!.toLowerCase();
  await page.waitForSelector('[data-testid=run-result][data-state=sent]', { timeout: 40_000, state: 'attached' });
  await shot('chat-done');
  expect(await ask('run_result', { run })).toMatchObject({ state: 'done', shortId: 'passmint', steps: [{ number: 1, state: 'done', txHash }] });
});
