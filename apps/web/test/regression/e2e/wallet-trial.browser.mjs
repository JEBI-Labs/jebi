/**
 * The wallet test (mcp-view/wallet-trial.ts) end to end, without the internet: Chromium with a chat app's
 * sandbox and CSP, a stand-in relay, and a second WalletConnect client as the wallet app.
 *   PLAYWRIGHT=/path/to/playwright node test/regression/e2e/wallet-trial.browser.mjs [screenshot dir]
 */
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const req = createRequire(import.meta.url), core = createRequire(req.resolve('@walletconnect/sign-client'));
const { SignClient } = req('@walletconnect/sign-client');
const { WebSocketServer } = createRequire(core.resolve('@walletconnect/core'))('ws');
const web = fileURLToPath(new URL('../../..', import.meta.url)), shots = process.argv[2];
const PORT = 8790, RELAY = `ws://127.0.0.1:${PORT}`, BUNDLE = `${web}node_modules/.cache/wallet-trial-test.js`;
const ok = (name, v, more = '') => { console.log(v ? 'PASS' : 'FAIL', name, more); if (!v) process.exitCode = 1; };

const subs = new Map(), kept = new Map(); let n = 1;
new WebSocketServer({ port: PORT }).on('connection', (ws) => {
  const push = (to, id, topic, message) => to.send(JSON.stringify({ jsonrpc: '2.0', id: Date.now() * 1000 + n++, method: 'irn_subscription', params: { id, data: { topic, message, publishedAt: Date.now(), tag: 0 } } }));
  const subscribe = (topic) => { const id = `s${n++}`; if (!subs.has(topic)) subs.set(topic, new Map()); subs.get(topic).set(ws, id); setTimeout(() => (kept.get(topic) ?? []).filter((m) => m.from !== ws).forEach((m) => push(ws, id, topic, m.message)), 5); return id; };
  const publish = (topic, message) => { if (!kept.has(topic)) kept.set(topic, []); kept.get(topic).push({ from: ws, message }); subs.get(topic)?.forEach((id, to) => { if (to !== ws) push(to, id, topic, message); }); return true; };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw), p = m.params; if (process.env.TRACE) console.log('relay', m.method, Object.keys(p ?? {}).join()); if (!m.method) return;
    const result = m.method === 'irn_subscribe' ? subscribe(p.topic) : m.method === 'irn_batchSubscribe' ? p.topics.map(subscribe) : m.method === 'irn_publish' ? publish(p.topic, p.message)
      : m.method === 'wc_proposeSession' ? publish(p.pairingTopic, p.sessionProposal)
        : m.method === 'wc_approveSession' ? (subscribe(p.sessionTopic), publish(p.pairingTopic, p.sessionProposalResponse), publish(p.sessionTopic, p.sessionSettlementRequest))
          : m.method.includes('etchMessages') ? { messages: [], hasMore: false } : true;
    ws.send(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  });
  ws.on('close', () => subs.forEach((s) => s.delete(ws)));
});

execFileSync('node', ['scripts/build-mcp-view.mjs'], { cwd: web, env: { ...process.env, MCP_VIEW_OUT: BUNDLE } });
const page0 = `${web}node_modules/.cache/wallet-trial-html.mjs`;
execFileSync('node', ['-e', `require('esbuild').buildSync({stdin:{contents:"import {walletTrialHtml} from './src/lib/mcp/wallet-trial.ts';process.stdout.write(walletTrialHtml('0'.repeat(32)))",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',packages:'external',outfile:${JSON.stringify(page0)},plugins:[{name:'config',setup(b){b.onResolve({filter:/server-config$/},()=>({path:'c',namespace:'c'}));b.onLoad({filter:/.*/,namespace:'c'},()=>({contents:"export const baseUrl='https://jebi.app'"}))}}]})`.replace('buildSync', 'build')], { cwd: web });
const html = execFileSync('node', [page0], { cwd: web }).toString();
const browser = await req(process.env.PLAYWRIGHT).chromium.launch();

async function open(connect, extra = '') { // connect: the CSP's connect-src; the relay is only answered when that names it
  const page = await browser.newPage({ viewport: { width: 520, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const links = [];
  if (process.env.TRACE) page.on('console', (m) => console.log('page', m.text().slice(0, 300)));
  await page.exposeFunction('opened', (u) => links.push(u));
  page.on('pageerror', (e) => ok('no script error', false, e.message));
  await page.route('https://chat.example/', (r) => r.fulfill({ contentType: 'text/html', body: '<body style="margin:8px;background:#0B0A08"><iframe id="f" src="https://sandbox.example/" sandbox="allow-scripts" style="border:0;width:504px;height:860px;color-scheme:dark"></iframe><script>addEventListener("message",e=>{const m=e.data,f=document.getElementById("f");if(m.id===undefined||!m.method)return;if(m.method==="ui/open-link")opened(m.params.url);f.contentWindow.postMessage({jsonrpc:"2.0",id:m.id,result:m.method==="ui/initialize"?{hostContext:{theme:"dark"}}:{}},"*")})</script>' }));
  await page.route('https://sandbox.example/', (r) => r.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': `default-src 'none'; script-src 'unsafe-inline' https://jebi.app; style-src 'unsafe-inline'; img-src data: https://jebi.app; connect-src ${connect}` }, body: extra + html }));
  await page.route('https://jebi.app/mcp/wallet-trial.js', (r) => r.fulfill({ contentType: 'text/javascript', body: readFileSync(BUNDLE) }));
  if (connect !== "'none'") await page.routeWebSocket(/^wss:\/\/relay\.walletconnect\.(org|com)\//, (ws) => {
    const up = new WebSocket(RELAY), early = [];
    up.onopen = () => early.splice(0).forEach((m) => up.send(m));
    up.onmessage = (e) => ws.send(e.data);
    ws.onMessage((m) => { if (up.readyState === 1) up.send(m); else early.push(m); });
    ws.onClose(() => up.close());
  });
  await page.goto('https://chat.example/');
  const f = page.frameLocator('#f');
  const state = (id, s) => f.locator(`#${id}[data-state=${s}]`).waitFor({ timeout: 25_000 }).catch(async () => { throw new Error(`${id} is not ${s}: ${await f.locator(`#${id} dd`).innerText()}`); }).then(() => f.locator(`#${id} dd`).innerText());
  await state('script', 'yes');
  return { page, f, state, links };
}

{ // A chat app that allows the relay; the wallet approves and signs.
  const { page, f, state, links } = await open('wss://relay.walletconnect.org wss://relay.walletconnect.com');
  ok('no extension: says so', /No extension/.test(await state('here', 'no')));
  ok('sandbox without storage: says so', /connect again/.test(await state('store', 'no')));
  await f.locator('#start').click();
  await state('relay', 'yes');
  await f.locator('#qr').waitFor();
  if (shots) await page.screenshot({ path: `${shots}/1-qr.png` });
  await f.locator('#open-metamask').click();
  for (let i = 0; i < 50 && !links.length; i++) await page.waitForTimeout(50);
  const link = new URL(links[0]);
  ok('MetaMask link', link.origin === 'https://metamask.app.link' && link.searchParams.get('uri').startsWith('wc:'));
  const wallet = await SignClient.init({ projectId: '0'.repeat(32), relayUrl: RELAY, logger: 'silent', telemetryEnabled: false, metadata: { name: 'Test Wallet', description: '', url: 'https://wallet.example', icons: [] } });
  const asked = [];
  wallet.on('session_proposal', async ({ id, params }) => {
    const chains = params.optionalNamespaces.eip155.chains;
    await wallet.approve({ id, namespaces: { eip155: { chains, methods: params.optionalNamespaces.eip155.methods, events: params.optionalNamespaces.eip155.events, accounts: chains.map((c) => `${c}:0x18c9bC617aE03be5D877e49598c1485AE28EaC18`) } } });
  });
  let refuse = true;
  wallet.on('session_request', async ({ topic, id, params }) => {
    asked.push(params);
    await wallet.respond({ topic, response: refuse ? { id, jsonrpc: '2.0', error: { code: 4001, message: 'User rejected' } } : { id, jsonrpc: '2.0', result: `0x${'11'.repeat(65)}` } });
    refuse = false;
  });
  await wallet.pair({ uri: link.searchParams.get('uri') });
  ok('wallet connected', /Test Wallet/.test(await state('wallet', 'yes')));
  ok('GIWA Sepolia offered', /accepts/.test(await state('giwa', 'yes')));
  await f.locator('#sign').click();
  ok('a refusal is shown, and can be tried again', /rejected/i.test(await state('prompt', 'no')));
  await f.locator('#sign').click();
  ok('signed from the chat', /signed/.test(await state('prompt', 'yes')));
  if (shots) await page.screenshot({ path: `${shots}/2-done.png` });
  ok('only a fixed message was asked for, on GIWA', asked.length === 2 && asked.every((a) => a.chainId === 'eip155:91342' && a.request.method === 'personal_sign' && Buffer.from(a.request.params[0].slice(2), 'hex').toString().startsWith('JEBI wallet test.')));
  await page.close();
}
{ // A chat app that blocks it: a reason, and a way to try again.
  const { page, f, state } = await open("'none'");
  await f.locator('#start').click();
  ok('blocked relay: explains', (await state('relay', 'no')).length > 5, await f.locator('#relay dd').innerText());
  ok('can try again', await f.locator('#start').isVisible());
  if (shots) await page.screenshot({ path: `${shots}/3-blocked.png` });
  await page.close();
}
{ // An extension that reaches into the window.
  const { page, f, state } = await open("'none'", '<script>window.ethereum={request:async({method})=>method==="eth_requestAccounts"?["0x18c9bC617aE03be5D877e49598c1485AE28EaC18"]:"0x11"}</script>');
  await f.locator('#use-here').click();
  ok('extension in the window', /signed from this window/.test(await f.locator('#here dd', { hasText: 'signed' }).innerText({ timeout: 10_000 })), await state('here', 'yes'));
  await page.close();
}
await browser.close();
process.exit();
