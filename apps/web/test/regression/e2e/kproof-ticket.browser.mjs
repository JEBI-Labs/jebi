/**
 * The adult ticket card from an empty chain to a minted ticket, in a real browser (docs/kproof.md).
 *
 * Real: the deployment transactions of contracts/scripts/proof-pass.ts, the built site, its database, the
 * card. The chain is a local anvil with GIWA's chain id. Stand-ins: KProof's relay (a local server) and
 * verifier (a true proof needs a person's mobile ID); the real verifier on GIWA is asked once, directly,
 * to refuse a made-up proof (GIWA=0 skips that).
 *
 *   NEXT_PUBLIC_BASE_URL=http://localhost:3392 NEXT_PUBLIC_GIWA_RPC=http://127.0.0.1:8697 pnpm --filter web build
 *   DATABASE_URL=… ANVIL=…/anvil PLAYWRIGHT=…/playwright [SHOTS=dir] node test/regression/e2e/kproof-ticket.browser.mjs
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, encodeFunctionData, hexToBytes, http, keccak256, numberToHex, parseAbi, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { signedBody } from '../../../scripts/card-signing.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT);
const web = fileURLToPath(new URL('../../../', import.meta.url));
const root = join(web, '../..');
const RPC = 'http://127.0.0.1:8697', SITE = 'http://localhost:3392', RELAY = 'http://127.0.0.1:8698';
const manifest = JSON.parse(readFileSync(join(root, 'contracts/deployments/giwa-sepolia.json'), 'utf8'));
const TICKET = manifest.contracts.JebiTicket.address;
const VERIFIER = '0x07fbD7Ec04a30e52bcF63d7BEB89af7248e21446', STATUS_KEY = '0x063821b0472a87b21092c616d8727ae1dfce6731cec4de2fb0bc63565c7e7528';
const QUESTION = '0xa28fbedec05196746bccf0df17f3278af1b97f21af170433ae099b80460d7d7f';
const signerKey = generatePrivateKey();
const [ALICE, BOB] = [generatePrivateKey(), generatePrivateKey()].map((k) => privateKeyToAccount(k).address);
const children = [];
let shown; // the page to show when a step fails
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f) => { for (let i = 0; i < 120; i++) { try { if (await f()) return; } catch { /* not yet */ } await sleep(250); } throw new Error(`timeout: ${what}`); };
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) process.exitCode = 1; };
const rpc = async (method, params = []) => {
  const j = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
  if (j.error) throw Object.assign(new Error(j.error.message), j.error);
  return j.result;
};
const spread = (w) => [...hexToBytes(w)].map((b) => numberToHex(b, { size: 32 }));
const inputsFor = (person) => [
  ...spread(keccak256(toHex('jebi.app/adult-2007'))), ...spread(keccak256(toHex(`${person} name`))), ...spread(QUESTION), ...spread(keccak256(toHex(`${person} holder`))),
  numberToHex(Number(new Date(Date.now() + 32_400_000).toISOString().slice(0, 10).replace(/-/g, '')), { size: 32 }), STATUS_KEY,
];

/** KProof's relay: answers as the real one did on 2026-12-31; the test sets how a request goes. */
const requests = new Map();
let last;
const relay = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; }).on('end', () => {
    const reply = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    const path = req.url.replace('/api/v1', '');
    if (path === '/challenge') return reply(200, { requestId: crypto.randomUUID(), challenge: `0x${'ab'.repeat(32)}`, expiresAt: Date.now() + 120_000 });
    if (path === '/proof/request') {
      const b = JSON.parse(raw);
      last = b.requestId;
      requests.set(b.requestId, { status: 'pending' });
      return reply(201, { requestId: b.requestId, deepLink: `kproof://proof-request?data=${Buffer.from(JSON.stringify({ requestId: b.requestId, circuitId: b.circuitId, scope: b.scope, inputs: b.inputs, callbackUrl: 'https://api.koreanproof.com/api/v1/proof/callback', dappName: b.dappName, createdAt: new Date().toISOString() })).toString('base64url')}`, status: 'pending' });
    }
    const r = requests.get(path.split('/').pop());
    return r ? reply(200, r) : reply(404, { error: 'Request not found or expired' });
  });
});

const walletScript = (account) => `(()=>{let id=0;const p={isMetaMask:true,on(){return this},removeListener(){return this},async request({method,params}){
if(method==='eth_requestAccounts')sessionStorage.on=1;if(/accounts/i.test(method))return sessionStorage.on?['${account}']:[];if(/Permissions/.test(method)){sessionStorage.on=1;return[{parentCapability:'eth_accounts'}]}if(method==='wallet_getCapabilities')return{};if(method==='wallet_switchEthereumChain')return null;
const r=await(await fetch('${RPC}',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})})).json();if(r.error)throw Object.assign(new Error(r.error.message),r.error);return r.result}};
window.ethereum=p;const i={uuid:'1d6f9b5e-0000-4000-8000-000000000001',name:'MetaMask',icon:'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22/>',rdns:'io.metamask'};
const a=()=>dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail:Object.freeze({info:i,provider:p})}));addEventListener('eip6963:requestProvider',a);a()})()`;

async function main() {
  children.push(spawn(process.env.ANVIL, ['--port', '8697', '--chain-id', '91342', '--auto-impersonate', '--block-time', '1', '--silent'], { stdio: 'inherit' }));
  relay.listen(8698, '127.0.0.1');
  await until('anvil', () => rpc('eth_chainId'));
  const chain = createPublicClient({ transport: http(RPC) });
  for (const a of [manifest.roles.admin, ALICE, BOB]) await rpc('anvil_setBalance', [a, '0xde0b6b3a7640000']);

  // KProof's real verifier refuses a made-up proof.
  const verify = parseAbi(['function verify(bytes proof, bytes32[] publicInputs) view returns (bool)']);
  if (process.env.GIWA !== '0') {
    const ask = { to: VERIFIER, data: encodeFunctionData({ abi: verify, functionName: 'verify', args: [`0x${'11'.repeat(8000)}`, inputsFor('nobody')] }) };
    // curl, because Node's fetch ignores a proxy from the environment.
    const j = JSON.parse(execFileSync('curl', ['-s', '-m', '20', '-H', 'content-type: application/json', '-d', '@-', 'https://sepolia-rpc.giwa.io'], { input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [ask, 'latest'] }) }));
    check('the real KProof verifier on GIWA refuses a made-up proof', /revert/.test(j.error?.message ?? ''), j.error?.message);
  }
  await rpc('anvil_setCode', [VERIFIER, '0x600160005260206000f3']); // stand-in: accepts everything

  // Deploy exactly what the admin will sign.
  const dir = mkdtempSync(join(tmpdir(), 'kproof-'));
  const env = { ...process.env, GIWA_RPC: RPC, KPROOF_SIGNER: privateKeyToAccount(signerKey).address };
  const viteNode = join(realpathSync(join(web, 'node_modules/vitest')), '../vite-node/vite-node.mjs');
  execFileSync(process.execPath, [viteNode, 'contracts/scripts/proof-pass.ts', `--json=${dir}/txs.json`], { cwd: root, env });
  const txs = JSON.parse(readFileSync(`${dir}/txs.json`, 'utf8'));
  const gas = [];
  for (const { label, ...tx } of txs) {
    const hash = await rpc('eth_sendTransaction', [tx]);
    let rc;
    await until(label, async () => (rc = await rpc('eth_getTransactionReceipt', [hash])));
    if (rc.status !== '0x1') throw new Error(`${label} reverted`);
    gas.push(Number(rc.gasUsed));
  }
  check('the three admin transactions go through', txs.length === 3, `gas ${gas.join(', ')}`);
  check('the script then has nothing left to do', /nothing to do/.test(execFileSync(process.execPath, [viteNode, 'contracts/scripts/proof-pass.ts'], { cwd: root, env, encoding: 'utf8' })));

  children.push(spawn('node_modules/.bin/next', ['start', '-p', '3392'], { cwd: web, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, GIWA_RPC: RPC, NEXT_PUBLIC_BASE_URL: SITE, JEBI_KPROOF_SIGNER_KEY: signerKey, JEBI_KPROOF_RELAY_URL: RELAY } }));
  await until('site', async () => (await fetch(`${SITE}/api/health`)).status < 500);

  const creator = privateKeyToAccount(generatePrivateKey());
  const card = { template: 'chain', params: { stages: [{ blockId: 'jebi.ticket.claim', params: {} }] }, title: 'Adult show ticket', description: 'A free sample ticket for people born in 2007 or earlier. Prove your age with KProof, then take your ticket. One per person.', icon: `${SITE}/img/cards/mint.jpg` };
  const published = await (await fetch(`${SITE}/api/blinks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(await signedBody(card, creator)) })).json();
  if (!published.shortId) throw new Error(`not published: ${JSON.stringify(published)}`);
  const url = `${SITE}/b/${published.shortId}`;

  const browser = await chromium.launch();
  const open = async (account, options = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 1250 }, deviceScaleFactor: 2, colorScheme: 'dark', ...options });
    if (account) await ctx.addInitScript({ content: walletScript(account) });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15_000);
    shown = page;
    page.on('pageerror', (e) => check('no page errors', false, e.message.slice(0, 200)));
    await page.goto(url);
    return page;
  };
  const gate = (p, state) => p.locator(`[data-testid=proof-gate]${state ? `[data-state=${state}]` : ''}`);
  const shot = (p, name) => (process.env.SHOTS ? p.screenshot({ path: join(process.env.SHOTS, `${name}.png`) }) : undefined);
  const connect = async (p) => {
    await gate(p).getByRole('button', { name: /connect wallet/i }).click();
    const w = p.getByRole('button', { name: /MetaMask/ }).first();
    await w.click({ timeout: 5000 }).catch(() => {});
    await gate(p, 'idle').waitFor();
  };
  const run = (p) => p.locator('.cp-card .jebi-bak__button').first();
  const tickets = (a) => chain.readContract({ address: TICKET, abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [a] });

  const a = await open(ALICE);
  await gate(a, 'no-wallet').waitFor();
  await shot(a, '1-start');
  await connect(a);
  await run(a).click();
  await a.getByText(/prove it with the KProof app first/i).first().waitFor();
  check('without a proof the card says what is missing', (await tickets(ALICE)) === 0n);

  await a.reload();
  await gate(a, 'idle').waitFor();
  await a.getByTestId('proof-ask').click();
  await gate(a, 'waiting').waitFor();
  await a.waitForTimeout(500);
  const drawn = await a.getByTestId('proof-code').evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) n += d[i] < 128 ? 1 : 0; return n / (d.length / 4); });
  check('the code is drawn', drawn > 0.3 && drawn < 0.7);
  await shot(a, '2-code');
  if (process.env.SHOTS) await a.getByTestId('proof-code').screenshot({ path: join(process.env.SHOTS, 'code.png') });
  await a.reload();
  await gate(a, 'waiting').waitFor();
  check('a reload keeps the request', requests.size === 1);

  requests.set(last, { status: 'generating' });
  await gate(a, 'proving').waitFor();
  requests.set(last, { status: 'completed', circuit: 'mdl_kr_age', proof: `0x${'22'.repeat(8000)}`, publicInputs: inputsFor('alice') });
  await gate(a, 'ready').waitFor();
  await shot(a, '3-checked');
  const pressed = Date.now();
  await a.getByTestId('proof-save').click();
  await gate(a, 'passed').waitFor();
  check('the pass is saved for the wallet', true, `${((Date.now() - pressed) / 1000).toFixed(1)} s`);
  await shot(a, '4-passed');
  if (await a.getByText(/try again|retry/i).first().isVisible().catch(() => false)) await a.getByText(/try again|retry/i).first().click();
  await run(a).click();
  await until('ticket', async () => (await tickets(ALICE)) === 1n);
  await a.waitForTimeout(1500);
  await shot(a, '5-ticket');
  check('the ticket is minted', true);

  const b = await open(BOB);
  await connect(b);
  await b.getByTestId('proof-ask').click();
  await gate(b, 'waiting').waitFor();
  requests.set(last, { status: 'completed', circuit: 'mdl_kr_age', proof: '0x2222', publicInputs: inputsFor('alice') });
  await gate(b, 'used').waitFor();
  check('the same person gets nothing with a second wallet', (await tickets(BOB)) === 0n);
  await b.reload();
  await gate(b, 'idle').waitFor();
  await b.getByTestId('proof-ask').click();
  await gate(b, 'waiting').waitFor();
  requests.set(last, { status: 'error', errorCode: 'E2002', error: 'not met' });
  await gate(b, 'no').waitFor();
  check('a minor is told so', /only for people born in 2007 or earlier/.test(await gate(b).innerText()));

  const phone = await open(BOB, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  await connect(phone);
  await phone.getByTestId('proof-ask').click();
  const href = await phone.getByTestId('proof-open').getAttribute('href');
  check('a phone gets a button into the KProof app', href.startsWith('kproof://proof-request?data='));
  check('no sideways scroll on a phone', await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.SHOTS) await phone.screenshot({ path: join(process.env.SHOTS, '6-phone.png'), fullPage: true });
  const uri = await chain.readContract({ address: TICKET, abi: parseAbi(['function tokenURI(uint256) view returns (string)']), functionName: 'tokenURI', args: [1n] });
  check('the ticket describes itself', JSON.parse(Buffer.from(uri.split(',')[1], 'base64')).name === 'JEBI Adult Show Ticket #1');
  await browser.close();
}

main().catch(async (e) => {
  check('run', false, e.message.slice(0, 600));
  const text = await shown?.locator('.cp-stage').innerText().catch(() => '');
  if (text) console.log(text);
  if (process.env.SHOTS) await shown?.screenshot({ path: join(process.env.SHOTS, 'failed.png') }).catch(() => {});
}).finally(() => { relay.close(); for (const c of children) c.kill(); setTimeout(() => process.exit(), 500); });
