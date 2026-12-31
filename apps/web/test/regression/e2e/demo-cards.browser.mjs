/**
 * The five Korean demo cards (docs/demo-cards.md) in a real browser: published from contracts/demo-cards.json,
 * proven, paid and claimed.
 *
 * Real: the deployment transactions of proof-pass.ts and demo-cards.ts, the built site, its database, the
 * cards. The chain is a local anvil with GIWA's chain id. Stand-ins: KProof's relay and its two verifiers (a
 * true proof needs a person's mobile ID), and the answers of Binance and Upbit.
 *
 * Build and run as kproof-ticket.browser.mjs says (same ports, so not at the same time).
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, decodeFunctionData, formatEther, hexToBytes, http, keccak256, numberToHex, parseAbi, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { signedBody } from '../../../scripts/card-signing.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT);
const web = fileURLToPath(new URL('../../../', import.meta.url));
const root = join(web, '../..');
const RPC = 'http://127.0.0.1:8697', SITE = 'http://localhost:3392', RELAY = 'http://127.0.0.1:8698';
const { contracts, roles } = JSON.parse(readFileSync(join(root, 'contracts/deployments/giwa-sepolia.json'), 'utf8'));
const { cards } = JSON.parse(readFileSync(join(root, 'contracts/demo-cards.json'), 'utf8'));
const signerKey = generatePrivateKey();
const creator = privateKeyToAccount(generatePrivateKey());
const [ALICE, BOB] = [0, 1].map(() => privateKeyToAccount(generatePrivateKey()).address);
const CODE = 'HANGANG7', KRW_PER_ETH = 4_366_740;
const children = [];
let shown; // the page to show when a step fails
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f) => { for (let i = 0; i < 80; i++) { try { if (await f()) return; } catch { /* not yet */ } await sleep(250); } throw new Error(`timeout: ${what}`); };
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) process.exitCode = 1; };
const rpc = async (method, params = []) => {
  const j = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
};
const spread = (w) => [...hexToBytes(w)].map((b) => numberToHex(b, { size: 32 }));

/** Each gate's config by scope, read from the setGate transactions the admin would sign. */
const gates = new Map();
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
      last = b;
      requests.set(b.requestId, { status: 'pending' });
      return reply(201, { requestId: b.requestId, deepLink: `kproof://proof-request?data=${Buffer.from(JSON.stringify({ requestId: b.requestId, circuitId: b.circuitId, scope: b.scope, inputs: b.inputs, callbackUrl: 'https://api.koreanproof.com/api/v1/proof/callback', dappName: b.dappName, createdAt: new Date().toISOString() })).toString('base64url')}`, status: 'pending' });
    }
    const r = requests.get(path.split('/').pop());
    return r ? reply(200, r) : reply(404, { error: 'Request not found or expired' });
  });
});
/** `person` proves the last request on their phone. */
const prove = (person) => {
  const g = gates.get(keccak256(toHex(last.scope)));
  requests.set(last.requestId, { status: 'completed', circuit: last.circuitId, proof: `0x${'22'.repeat(8000)}`, publicInputs: [
    ...spread(g.scope), ...spread(keccak256(toHex(`${person} name ${last.scope}`))), ...spread(g.question), ...spread(keccak256(toHex(`${person} holder ${last.scope}`))),
    numberToHex(Number(new Date(Date.now() + 32_400_000).toISOString().slice(0, 10).replace(/-/g, '')), { size: 32 }), g.statusKey,
  ] });
};

const walletScript = (account) => `(()=>{let id=0;const p={isMetaMask:true,on(){return this},removeListener(){return this},async request({method,params}){
if(method==='eth_requestAccounts')localStorage.on=1;if(/accounts/i.test(method))return localStorage.on?['${account}']:[];if(/Permissions/.test(method)){localStorage.on=1;return[{parentCapability:'eth_accounts'}]}if(method==='wallet_getCapabilities')return{};if(method==='wallet_switchEthereumChain')return null;
const r=await(await fetch('${RPC}',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})})).json();if(r.error)throw Object.assign(new Error(r.error.message),r.error);return r.result}};
window.ethereum=p;const i={uuid:'1d6f9b5e-0000-4000-8000-000000000001',name:'MetaMask',icon:'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22/>',rdns:'io.metamask'};
const a=()=>dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail:Object.freeze({info:i,provider:p})}));addEventListener('eip6963:requestProvider',a);a()})()`;

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'demo-cards-'));
  children.push(spawn(process.env.ANVIL, ['--port', '8697', '--chain-id', '91342', '--auto-impersonate', '--block-time', '1', '--silent'], { stdio: 'inherit' }));
  relay.listen(8698, '127.0.0.1');
  await until('anvil', () => rpc('eth_chainId'));
  const chain = createPublicClient({ transport: http(RPC) });
  for (const a of [roles.admin, ALICE, BOB]) await rpc('anvil_setBalance', [a, '0xde0b6b3a7640000']);
  for (const verifier of ['0x07fbD7Ec04a30e52bcF63d7BEB89af7248e21446', '0xF9be72dBf5de34aDC8C5B84Cdc04b97f01E39a50']) await rpc('anvil_setCode', [verifier, '0x600160005260206000f3']);

  // Send exactly what the admin will sign.
  const viteNode = join(realpathSync(join(web, 'node_modules/vitest')), '../vite-node/vite-node.mjs');
  const env = { ...process.env, GIWA_RPC: RPC, KPROOF_SIGNER: privateKeyToAccount(signerKey).address, CODE };
  const admin = async (script, ...flags) => {
    execFileSync(process.execPath, [viteNode, `contracts/scripts/${script}.ts`, `--json=${dir}/txs.json`, ...flags], { cwd: root, env });
    const txs = JSON.parse(readFileSync(`${dir}/txs.json`, 'utf8'));
    let gas = 0;
    for (const { label, ...tx } of txs) {
      const hash = await rpc('eth_sendTransaction', [tx]);
      let rc;
      await until(label, async () => (rc = await rpc('eth_getTransactionReceipt', [hash])));
      if (rc.status !== '0x1') throw new Error(`${label} reverted`);
      gas += Number(rc.gasUsed);
    }
    return { txs, gas };
  };
  await admin('proof-pass');
  const { txs, gas } = await admin('demo-cards');
  check('the ten admin transactions go through', txs.length === 10, `gas ${gas}`);
  const setGate = parseAbi(['struct Gate { address verifier; address signer; bytes32 scope; bytes32 question; bytes32 statusKey; }', 'function setGate(bytes32 gate, Gate config)']);
  for (const tx of txs.filter((t) => t.label.startsWith('Set the gate'))) { const g = decodeFunctionData({ abi: setGate, data: tx.data }).args[1]; gates.set(g.scope, g); }
  check('the script then has nothing left to do', /nothing to do/.test(execFileSync(process.execPath, [viteNode, 'contracts/scripts/demo-cards.ts'], { cwd: root, env, encoding: 'utf8' })));

  // Binance and Upbit answer inside the site's process.
  const prices = join(dir, 'prices.mjs');
  writeFileSync(prices, `const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url?.url ?? url);
  if (u.startsWith('https://data-api.binance.vision/')) return Response.json({ symbol: 'ETHUSDT', price: '2950.50' });
  if (u.startsWith('https://api.upbit.com/')) return Response.json([{ market: 'KRW-USDT', trade_price: 1480 }, { market: 'KRW-ETH', trade_price: 4370000 }]);
  return real(url, init);
};`);
  children.push(spawn(process.execPath, ['--import', prices, join(realpathSync(join(web, 'node_modules/next')), 'dist/bin/next'), 'start', '-p', '3392'], { cwd: web, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, GIWA_RPC: RPC, NEXT_PUBLIC_BASE_URL: SITE, JEBI_KPROOF_SIGNER_KEY: signerKey, JEBI_KPROOF_RELAY_URL: RELAY } }));
  await until('site', async () => (await fetch(`${SITE}/api/health`)).status < 500);

  const publish = async ({ title, description, picture, stages }) => {
    const card = { template: 'chain', params: { stages: stages.map((s) => ({ params: {}, ...s })) }, title, description, icon: `${SITE}/img/cards/${picture}.jpg` };
    const r = await (await fetch(`${SITE}/api/blinks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(await signedBody(card, creator)) })).json();
    if (!r.shortId) throw new Error(`not published: ${JSON.stringify(r)}`);
    return r.shortId;
  };
  const id = {};
  for (const c of cards) id[c.picture] = await publish(c);
  // The bridge step runs on Ethereum Sepolia, which is not here: the purchase is run from a card of its own.
  id.buy = await publish({ ...cards[0], stages: [cards[0].stages[1]] });
  check('all five cards are published', cards.length === 5);

  const browser = await chromium.launch();
  const context = async (account, options = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 1250 }, deviceScaleFactor: 2, colorScheme: 'dark', locale: 'ko-KR', ...options });
    if (account) await ctx.addInitScript({ content: walletScript(account) });
    ctx.setDefaultTimeout(15_000);
    return ctx;
  };
  const open = async (ctx, card) => {
    const page = await ctx.newPage();
    shown = page;
    page.on('pageerror', (e) => check('no page errors', false, e.message.slice(0, 200)));
    await page.goto(`${SITE}/b/${id[card]}`);
    return page;
  };
  const gate = (p, state) => p.locator(`[data-testid=proof-gate]${state ? `[data-state=${state}]` : ''}`);
  const shot = (p, name, o) => (process.env.SHOTS ? p.screenshot({ path: join(process.env.SHOTS, `${name}.png`), ...o }) : undefined);
  const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' };

  // How each card looks to someone who just opened it.
  await Promise.all([['desktop', {}], ['phone', phone]].map(async ([name, options]) => {
    const ctx = await context(undefined, options);
    for (const c of cards) {
      const p = await open(ctx, c.picture);
      await gate(p, 'no-wallet').waitFor();
      await p.locator('.cp-card img').first().evaluate((i) => i.decode());
      if (c.picture === 'crew') check('the button shows the fee', /10,000 dKRW/.test(await p.locator('.cp-card .jebi-bak__button').first().innerText()));
      if (name === 'phone') check(`${c.picture}: no sideways scroll on a phone`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shot(p, `${name}-${c.picture}`, { fullPage: true });
      await p.close();
    }
  }));
  if (process.env.ONLY_LOOK) return browser.close();

  const connect = async (p) => {
    await gate(p, 'no-wallet').waitFor();
    await gate(p).getByRole('button', { name: '지갑 연결하고 시작하기' }).click();
    await p.getByRole('button', { name: /MetaMask/ }).first().click({ timeout: 5000 }).catch(() => {});
    await gate(p, 'idle').waitFor();
  };
  const pass = async (p, person) => {
    await gate(p, 'idle').waitFor();
    await p.getByTestId('proof-ask').click();
    await gate(p, 'waiting').waitFor();
    prove(person);
  };
  const save = async (p) => { await gate(p, 'ready').waitFor(); await p.getByTestId('proof-save').click(); };
  const run = (p) => p.locator('.cp-card .jebi-bak__button').first();
  const read = (name, functionName, ...args) => chain.readContract({ address: contracts[name].address, abi: parseAbi(['function balanceOf(address) view returns (uint256)', 'function totalMinted() view returns (uint256)']), functionName, args });
  const won = async (a) => Number(formatEther(await read('JebiDemoKRW', 'balanceOf', a)));
  const ask = async (card, account, query = '') => (await fetch(`${SITE}/api/calls/${id[card]}?${query}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account }) })).json();

  const alice = await context(ALICE);
  const a = await open(alice, 'airdrop');
  await connect(a);
  await pass(a, 'alice');
  await save(a);
  await gate(a, 'passed').waitFor();
  await run(a).click();
  await until('airdrop', async () => (await won(ALICE)) === 10_000);
  await a.waitForTimeout(1500);
  await shot(a, 'run-airdrop');
  check('the airdrop pays 10,000 dKRW', true);
  check('and only once', /이미 받으셨습니다/.test(JSON.stringify(await ask('airdrop', ALICE))));

  // The proof of the airdrop also opens the purchase.
  const b = await open(alice, 'buy');
  await gate(b, 'passed').waitFor();
  await b.locator('.cp-card input').first().fill('0.06');
  await run(b).click();
  await until('purchase', async () => (await won(ALICE)) > 10_000);
  await b.waitForTimeout(1500);
  await shot(b, 'run-buy');
  check('0.06 ETH buys dKRW at the signed price', Math.abs((await won(ALICE)) - 10_000 - 0.06 * KRW_PER_ETH) < 0.001, `${await won(ALICE)} dKRW`);
  check('the creator gets 1% of the ETH', (await chain.getBalance({ address: creator.address })) === 6n * 10n ** 14n);

  const c = await open(alice, 'crew');
  await pass(c, 'alice');
  check('the first question is the age', last.circuitId === 'mdl_kr_age');
  await save(c);
  await until('second question', async () => (await c.locator('.cp-gate-step').innerText()) === '2/2');
  await pass(c, 'alice');
  check('the second is the address, and the app names the wallet', last.circuitId === 'mdl_kr_region' && /용산구/.test(JSON.stringify(last.inputs)) && last.dappName.includes(ALICE.slice(0, 6)), last.dappName);
  await shot(c, 'run-crew-proof');
  await save(c);
  await gate(c, 'passed').waitFor();
  check('before the check-in opens nobody gets the pass', /체크인 시간이 아닙니다/.test(JSON.stringify(await ask('crew', ALICE, `code=${CODE}`))));
  await admin('demo-cards', '--check-in=crew');
  check('a wrong code is refused', /코드가 맞지 않습니다/.test(JSON.stringify(await ask('crew', ALICE, 'code=WRONG123'))));
  const before = await won(ALICE);
  await c.locator('.cp-card input').first().fill(CODE);
  await run(c).click();
  await until('crew pass', async () => (await read('CrewPass', 'balanceOf', ALICE)) === 1n);
  await c.waitForTimeout(1500);
  await shot(c, 'run-crew');
  check('the check-in costs 10,000 dKRW, 10% to the creator', Math.round(before - (await won(ALICE))) === 10_000 && (await won(creator.address)) === 1_000);

  const w = await open(alice, 'whisky');
  await pass(w, 'alice');
  await save(w);
  await gate(w, 'passed').waitFor();
  await run(w).click();
  await until('whisky', async () => (await read('WhiskyPass', 'balanceOf', ALICE)) === 1n);
  await w.waitForTimeout(1500);
  await shot(w, 'run-whisky');
  check('the whisky costs 230,000 dKRW, 10% to the creator', (await won(creator.address)) === 24_000);
  check('one bottle per person', /이미 받으셨습니다/.test(JSON.stringify(await ask('whisky', ALICE))));

  // The same person with a second wallet.
  const bob = await context(BOB);
  const d = await open(bob, 'airdrop');
  await connect(d);
  await pass(d, 'alice');
  await gate(d, 'used').waitFor();
  await shot(d, 'run-second-wallet');
  check('a second wallet of the same person gets nothing', (await won(BOB)) === 0 && /분만 참여할 수 있습니다/.test(JSON.stringify(await ask('airdrop', BOB))));
  await d.reload();
  await gate(d, 'idle').waitFor();
  await d.getByTestId('proof-ask').click();
  await gate(d, 'waiting').waitFor();
  requests.set(last.requestId, { status: 'error', errorCode: 'E2002', error: 'not met' });
  await gate(d, 'no').waitFor();
  check('someone who does not meet the condition is told so', /증명되지 않았습니다/.test(await gate(d).innerText()));
  await browser.close();
}

main().catch(async (e) => {
  check('run', false, e.message.slice(0, 600));
  const text = await shown?.locator('.cp-stage').innerText().catch(() => '');
  if (text) console.log(text);
  if (process.env.SHOTS) await shown?.screenshot({ path: join(process.env.SHOTS, 'failed.png') }).catch(() => {});
}).finally(() => { relay.close(); for (const c of children) c.kill(); setTimeout(() => process.exit(), 500); });
