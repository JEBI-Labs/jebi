#!/usr/bin/env node
/**
 * Creates the 7 JEBI showcase cards (chain calls over the partner registry) via POST /api/blinks,
 * signed by their creator, and prints their URLs. Only for path B of
 * docs/handover/06-showcase-and-test-data.md (contracts redeployed or an empty database): with the
 * existing database kept (path A) the cards are already there — do not run this.
 *
 *   CREATOR_KEY=0x… node apps/web/scripts/seed-showcase.mjs [baseUrl] [--check] [--map] [--dry-run]
 *
 * baseUrl defaults to http://localhost:3000. Every run creates NEW cards with NEW shortIds (links
 * change), so run it once per database.
 *   CREATOR_KEY  the creator's key, environment only, never printed (showcase: demo wallet 1,
 *                0x0a13…5A75, docs/wallets.md). Required except with --dry-run. It is also the
 *                "Tip the creator" recipient.
 *   --check      after creating, every stage of every card is loaded (GET metadata) and built
 *                (POST unsigned tx for a sample account); any failure exits non-zero.
 *   --map        prints the old → new shortId mapping of the live showcase and the files that
 *                reference the old shortIds (update them: see the handover doc).
 *   --dry-run    publishes nothing: signs the 7 payloads locally and prints them (a throwaway key
 *                when CREATOR_KEY is unset). With --check, checks the EXISTING showcase cards on
 *                baseUrl (the old shortIds) instead — read-only, safe against the live site.
 *
 * Self-contained: no external image host. The icon is left out, so the server stores its default
 * icon ({origin}/card-icon.png) and each card shows its call type's house photograph — the same
 * photograph the live showcase shows (its i.postimg.cc icon counts as the default mark). Plain Node
 * (>= 18) + viem. Block ids and creator params: docs/registry.md. Unsigned legacy cards:
 * resign-showcase.mjs / sign-legacy-cards.mjs.
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { cardContentHash, signedBody } from './card-signing.mjs';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const unknownFlag = [...flags].find((f) => !['--check', '--map', '--dry-run'].includes(f));
if (unknownFlag) { console.error(`unknown option ${unknownFlag}`); process.exit(2); }
const [baseArg] = args.filter((a) => !a.startsWith('--'));
const BASE = (baseArg || 'http://localhost:3000').replace(/\/+$/, '');
const CHECK = flags.has('--check');
const MAP = flags.has('--map');
const DRY = flags.has('--dry-run');
const KEY = process.env.CREATOR_KEY?.trim();
if (KEY && !/^0x[0-9a-fA-F]{64}$/.test(KEY)) { console.error('CREATOR_KEY must be 0x + 64 hex'); process.exit(1); }
if (!KEY && !DRY) {
  console.error('set CREATOR_KEY (0x + 64 hex) in the environment: cards are signed by their creator');
  process.exit(1);
}
const ACCOUNT = privateKeyToAccount(KEY || generatePrivateKey());
if (!KEY) console.log(`(dry run without CREATOR_KEY: signing with a throwaway key, creator ${ACCOUNT.address})`);
/** The live showcase's creator (demo wallet 1). Another creator changes the tip recipient and the Dojang mark. */
const SHOWCASE_CREATOR = '0x0a1301df431cC9B855620149B865a3aC62d35A75';

// Card icons must be this site's pictures (web audit C-1): leave it out for the default.
const ICON = undefined;

// Live targets picked at listing time (re-check if a token graduates or is delisted):
// DexGate (DXGT, 0x28ba…51dE), the first showcase token, left its curve on 2026-12-01: NEXIUM replaces it.
const AMMORA_NEXIUM_CURVE = '0x3A0d0B799B36aD548C806a27230E17a76489ea00'; // NEXIUM (NXM) bonding curve
const SAE_SDOG_TOKEN = '0x9dfC7ee2Fb3c999C41AfBACDA1adc37654197EA5'; // SDOG on the SAE launchpad

/** `old` = the card's shortId on the live site (2026-11-29), for --map and --dry-run --check; never sent. */
const chain = (old, title, description, stages) => ({ old, card: { template: 'chain', title, description, icon: ICON, params: { stages } } });

const CARDS = [
  chain(
    '3x6rvjjb', 'Bridge to GIWA and buy NEXIUM',
    'Three steps from Ethereum Sepolia to your first GIWA launch token: bridge ETH to GIWA, wrap it into WETH, then buy NEXIUM (NXM) on its Ammora bonding curve. Wait for the bridged ETH to arrive on GIWA (about 1–3 minutes) before step 2.',
    [
      { blockId: 'giwa.bridge.deposit-eth', params: {}, label: 'Bridge ETH to GIWA' },
      { blockId: 'giwa.weth.wrap', params: {}, label: 'Wrap ETH' },
      { blockId: 'ammora.curve.buy', params: { curve: AMMORA_NEXIUM_CURVE }, label: 'Buy NEXIUM' },
    ],
  ),
  chain(
    '9zxn0emz', 'Get GIWA-ready',
    'Set up your GIWA identity in three steps: get DOJANG verified (0.001 ETH testnet fee), register your Upbit Web3 name, then claim 10 free TEST tokens from the GIWA faucet.',
    [
      { blockId: 'giwa.dojang.verify', params: {}, label: 'Get DOJANG verified' },
      { blockId: 'giwa.upname.register', params: {}, label: 'Register your UP name' },
      { blockId: 'giwa.faucet.test-token', params: {}, label: 'Claim TEST tokens' },
    ],
  ),
  chain(
    'xdzeth9r', 'Buy SDOG on SAE',
    'Claim 0.5 free test ETH from SAE, then spend some of it on SDOG, a token on the SAE launchpad.',
    [
      { blockId: 'sae.teth.claim', params: {}, label: 'Claim tETH' },
      { blockId: 'sae.launchpad.buy', params: { token: SAE_SDOG_TOKEN }, label: 'Buy SDOG' },
    ],
  ),
  chain(
    'xkwsp2mc', 'Earn with Giwater',
    'Deposit test USDC into the Giwater Earn vault and receive earnUSD shares that grow with the vault\'s yield.',
    [{ blockId: 'giwater.earn.deposit', params: {} }],
  ),
  chain(
    'ec1g3k2w', 'Try a crypto index with Quadrix',
    'Get the free qDUO test basket (mBTC + mWC), join Quadrix\'s qDUO index with it, then cash some shares back out — the whole life of an index fund in three taps.',
    [
      { blockId: 'quadrix.qduo.faucet', params: {}, label: 'Get test assets' },
      { blockId: 'quadrix.qduo.create', params: {}, label: 'Join qDUO' },
      { blockId: 'quadrix.qduo.redeem', params: {}, label: 'Cash out shares' },
    ],
  ),
  chain(
    'qpanskaf', 'Tip the creator',
    'Send any amount of ETH on GIWA Sepolia straight to the creator of this card.',
    [{ blockId: 'jebi.eth.transfer', params: { recipient: ACCOUNT.address }, label: 'Send a tip' }],
  ),
  chain(
    'cqkd3ecv', 'Mint a JEBI GOURD',
    'Mint one free JEBI GOURD NFT to your wallet on GIWA Sepolia.',
    [{ blockId: 'jebi.nft.mint', params: {} }],
  ),
];

/** Sample values for --check: user params a person would type on the card. */
const SAMPLE_INPUTS = { amount: '0.001', name: `jebi-${Date.now().toString(36)}`, shares: '100' };
const SAMPLE_ACCOUNT = '0x7a11000000000000000000000000000000005e11';

async function json(res) {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { error: `non-JSON response (${res.status}): ${text.slice(0, 200)}` }; }
}

async function createCard(card) {
  const res = await fetch(`${BASE}/api/blinks`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(await signedBody(card, ACCOUNT)),
  });
  const body = await json(res);
  if (!res.ok) throw new Error(`POST /api/blinks "${card.title}" → ${res.status}: ${body.error}`);
  return body;
}

/** GET each stage's metadata and POST its unsigned tx; returns one line per stage. */
async function checkCard(shortId, total) {
  const lines = [];
  for (let stage = 0; stage < total; stage++) {
    const metaUrl = `${BASE}/api/calls/${shortId}${total > 1 ? `?stage=${stage}` : ''}`;
    const metaRes = await fetch(metaUrl);
    const meta = await json(metaRes);
    if (!metaRes.ok) throw new Error(`GET ${metaUrl} → ${metaRes.status}: ${meta.error}`);
    const link = meta.links?.calls?.[0];
    if (!link?.href) throw new Error(`GET ${metaUrl}: no call link`);
    const href = link.href.replace(/\{(\w+)\}/g, (_m, k) => encodeURIComponent(SAMPLE_INPUTS[k] ?? ''));
    // The href carries the card's public base URL; post to the server we are talking to.
    const postUrl = `${BASE}${new URL(href).pathname}${new URL(href).search}`;
    const postRes = await fetch(postUrl, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ account: SAMPLE_ACCOUNT }),
    });
    const post = await json(postRes);
    if (!postRes.ok) throw new Error(`POST ${postUrl} → ${postRes.status}: ${post.error}`);
    const tx = post.transaction;
    const approvals = post.approvals?.length ?? 0;
    const next = post.next ? ' next✓' : '';
    lines.push(`    stage ${stage + 1}/${total} ${meta.label} | chain ${tx.chainId} to ${tx.to} value ${tx.value} approvals ${approvals}${next}`);
  }
  return lines;
}

/** Files that mention the live showcase shortIds (update them after a re-seed). */
const REFERENCES = [
  'README.md', 'README.ko.md', 'docs/protocol.md', 'docs/submission/07-judge-guide.md',
  'docs/handover/03-features.md', 'design/deck/index.html',
];

let failed = false;
const mapping = [];
if (ACCOUNT.address.toLowerCase() !== SHOWCASE_CREATOR.toLowerCase()) {
  console.log(`note: creator ${ACCOUNT.address} is not the live showcase creator ${SHOWCASE_CREATOR}: tips go to ${ACCOUNT.address}, and the Dojang mark depends on this wallet`);
}
if (DRY) {
  console.log(`DRY RUN — nothing is published to ${BASE}\n`);
  for (const { old, card } of CARDS) {
    const body = await signedBody(card, ACCOUNT);
    const stages = card.params.stages.map((st) => `${st.blockId}${Object.keys(st.params).length ? JSON.stringify(st.params) : ''}${st.label ? ` "${st.label}"` : ''}`);
    console.log(`${card.title}  (live: ${old})\n  icon ${body.icon ?? '(default)'}  contentHash ${cardContentHash(body)}\n  ${stages.join(' → ')}`);
  }
  if (CHECK) {
    console.log(`\nChecking the existing showcase cards on ${BASE} (read-only)`);
    for (const { old, card } of CARDS) {
      try {
        console.log(`${card.title}  ${old}`);
        for (const line of await checkCard(old, card.params.stages.length)) console.log(line);
      } catch (e) {
        failed = true;
        console.error(`FAILED ${card.title}: ${e.message}`);
      }
    }
  }
  process.exit(failed ? 1 : 0);
}

console.log(`Creating ${CARDS.length} showcase cards on ${BASE} as ${ACCOUNT.address}\n`);
for (const { old, card } of CARDS) {
  try {
    const created = await createCard(card);
    mapping.push({ old, now: created.shortId, title: card.title });
    console.log(`${card.title}\n  ${created.url}`);
    if (CHECK) for (const line of await checkCard(created.shortId, card.params.stages.length)) console.log(line);
  } catch (e) {
    failed = true;
    console.error(`FAILED ${card.title}: ${e.message}`);
  }
}
if (MAP && mapping.length) {
  console.log('\nold → new shortId');
  for (const m of mapping) console.log(`  ${m.old} → ${m.now}  ${m.title}`);
  console.log(`\nReferences to update (from the repository root):\n  sed -i ${mapping.map((m) => `-e 's/${m.old}/${m.now}/g'`).join(' ')} \\\n    ${REFERENCES.join(' ')}`);
}
process.exit(failed ? 1 : 0);
