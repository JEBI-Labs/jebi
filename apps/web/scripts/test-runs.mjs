#!/usr/bin/env node
/**
 * Runs JEBI cards on chain through the site API, from the team's own test wallets, so the router
 * events (per-block dashboard) and the run / points numbers on the site are not empty after a
 * redeploy or a fresh database. THESE ARE TEAM TEST TRANSACTIONS: never present them as user traction.
 *
 *   RUNNER_KEYS=0x…,0x… node apps/web/scripts/test-runs.mjs <baseUrl> [--runs N] [--cards id,id]
 *       [--amounts a,b,c] [--pace ms] [--dry-run] [--fund-from] [--fund-target ETH] [--rpc URL]
 *
 * Per run: GET the card's call metadata (once per card), POST /api/calls/{shortId}[?amount=…] for the
 * runner's address, sign and send the returned transaction on GIWA Sepolia, wait for the receipt,
 * then POST /api/points/claim { shortId, txHash[, stage] } with retry/backoff on 429 / 5xx / "receipt
 * not available yet". A runner whose balance cannot cover the next run is skipped from then on.
 * Ends with a summary: ok / failed / skipped, gas and value spent, claims credited / capped.
 *
 * Defaults: cards qpanskaf (Tip the creator) and cqkd3ecv (Mint a JEBI GOURD); amounts 0.0001,
 * 0.0002, 0.0005 ETH (for cards with an {amount}); runs = runners × cards × 2 (the server's
 * per-runner-per-card daily credit); pace 4000 ms between runs (claims are 20/min per IP).
 * Only GIWA Sepolia stages without token approvals or other typed parameters are supported.
 *
 * Keys: RUNNER_KEYS (comma-separated) and, with --fund-from, FUNDER_KEY — environment only, never
 * printed; only addresses are printed. --fund-from tops each runner up to --fund-target (default
 * 0.002 ETH) from FUNDER_KEY before the runs.
 * --dry-run sends nothing and claims nothing: it reads balances, builds every transaction through
 * the API and estimates its gas. Without RUNNER_KEYS it uses --addresses (public addresses) or one
 * throwaway address.
 *
 * Plain Node (>= 18) + viem. Docs: docs/handover/06-showcase-and-test-data.md.
 */
import { createPublicClient, createWalletClient, defineChain, formatEther, http, parseEther } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  GIWA_CHAIN_ID, UsageError, backoffMs, classifyClaim, fillHref, gasCost, isTransient, overCap, parseArgs, parseKeys,
  planRuns, summarize, topUp, unsupportedStage,
} from './test-runs-lib.mjs';

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (e) {
  if (!(e instanceof UsageError)) throw e;
  console.error(`${e.message}\nusage: RUNNER_KEYS=0x…,0x… node apps/web/scripts/test-runs.mjs <baseUrl> [--runs N] [--cards id,id] [--amounts a,b,c] [--pace ms] [--dry-run] [--fund-from] [--fund-target ETH]`);
  process.exit(2);
}
const BASE = opts.base;
const DRY = opts.dryRun;
const RPC = opts.rpc || process.env.GIWA_RPC || 'https://sepolia-rpc.giwa.io';
const giwa = defineChain({
  id: GIWA_CHAIN_ID, name: 'GIWA Sepolia', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const pub = createPublicClient({ chain: giwa, transport: http(RPC, { timeout: 30_000 }) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const eth = (wei) => `${formatEther(wei)} ETH`;

// ---- runners (keys from the environment only) ------------------------------------------------
let runners;
try {
  const keys = parseKeys(process.env.RUNNER_KEYS);
  if (keys.length) runners = keys.map((k) => ({ account: privateKeyToAccount(k), address: privateKeyToAccount(k).address }));
  else if (DRY && opts.addresses.length) runners = opts.addresses.map((a) => ({ address: a }));
  else if (DRY) {
    const a = privateKeyToAccount(generatePrivateKey());
    console.log(`(dry run without RUNNER_KEYS: using a throwaway address ${a.address}, balance 0)`);
    runners = [{ address: a.address }];
  } else throw new UsageError('set RUNNER_KEYS=0x…,0x… in the environment (or use --dry-run)');
} catch (e) {
  if (!(e instanceof UsageError)) throw e;
  console.error(e.message);
  process.exit(2);
}
if (!DRY && opts.addresses.length) { console.error('--addresses is only for --dry-run'); process.exit(2); }

async function api(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { error: `non-JSON response: ${text.slice(0, 120)}` }; }
  return { status: res.status, ok: res.ok, body: json, retryAfter: res.headers.get('retry-after') };
}

/** api() with retry/backoff on transient replies (429, 5xx, receipt not yet visible). */
async function apiRetry(method, path, body, attempts = 6) {
  let r;
  for (let i = 0; i < attempts; i++) {
    try {
      r = await api(method, path, body);
    } catch (e) {
      r = { status: 599, ok: false, body: { error: `network: ${e.message}` } };
    }
    if (r.ok || !isTransient(r.status, r.body)) return r;
    const wait = backoffMs(i, r.retryAfter);
    console.log(`      ${method} ${path} → ${r.status} (${r.body?.error ?? ''}); retry in ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
  return r;
}

// ---- preflight: every card's stages, read-only ------------------------------------------------
console.log(`${DRY ? 'DRY RUN — nothing is sent, nothing is claimed\n' : ''}site ${BASE}  rpc ${RPC}`);
const chainId = await pub.getChainId();
if (chainId !== GIWA_CHAIN_ID) { console.error(`rpc chain ${chainId}, expected ${GIWA_CHAIN_ID}`); process.exit(1); }

const cards = new Map();
for (const shortId of opts.cards) {
  const first = await apiRetry('GET', `/api/calls/${shortId}`);
  if (!first.ok) { console.error(`card ${shortId}: GET /api/calls → ${first.status} ${first.body?.error ?? ''}`); process.exit(1); }
  const total = first.body.stages?.length || 1;
  const stages = [];
  for (let i = 0; i < total; i++) {
    const meta = i === 0 && total === 1 ? first.body : (await apiRetry('GET', `/api/calls/${shortId}?stage=${i}`)).body;
    const link = meta?.links?.calls?.[0];
    const why = unsupportedStage(meta?.stages?.[i] ?? { chainId: meta?.chainId }, link);
    if (why || !link?.href) { console.error(`card ${shortId} stage ${i + 1}/${total}: not supported by this script: ${why ?? 'no call link'}`); process.exit(1); }
    stages.push({ href: link.href, routed: !!meta.stages?.[i]?.routed, blockId: meta.stages?.[i]?.blockId });
  }
  const needsAmount = stages.some((s) => s.href.includes('{amount}'));
  cards.set(shortId, { shortId, title: first.body.title, creator: first.body.creator?.address, stages, needsAmount });
  console.log(`card ${shortId}  "${first.body.title}"  ${stages.map((s) => `${s.blockId}${s.routed ? ' (routed)' : ''}`).join(' → ')}${needsAmount ? '  [amount]' : ''}`);
}

const plan = planRuns({
  runs: opts.runs, cards: opts.cards, amounts: opts.amounts, runners: runners.map((r) => r.address),
  needsAmount: (id) => cards.get(id).needsAmount,
});
console.log(`\n${plan.length} run(s) from ${runners.length} runner(s), pace ${opts.paceMs} ms`);
for (const o of overCap(plan)) {
  console.log(`  note: ${o.runner} runs ${o.shortId} ${o.runs}× — ${o.over} over the daily per-card credit: on chain, but no points`);
}
for (const r of runners) {
  for (const c of cards.values()) {
    if (c.creator && c.creator.toLowerCase() === r.address.toLowerCase()) console.log(`  note: runner ${r.address} is the creator of ${c.shortId}: no creator credit for those runs`);
  }
}

// ---- balances and optional funding ------------------------------------------------------------
for (const r of runners) r.balance = await pub.getBalance({ address: r.address });
console.log('\nrunners:');
for (const r of runners) console.log(`  ${r.address}  ${eth(r.balance)}`);

if (opts.fundFrom) {
  const target = parseEther(opts.fundTarget);
  let funder;
  try {
    const [k] = parseKeys(process.env.FUNDER_KEY, 'FUNDER_KEY');
    if (!k) throw new UsageError('--fund-from needs FUNDER_KEY in the environment');
    funder = privateKeyToAccount(k);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    console.error(e.message); process.exit(2);
  }
  const fbal = await pub.getBalance({ address: funder.address });
  console.log(`\nfunding from ${funder.address} (${eth(fbal)}) up to ${opts.fundTarget} ETH each`);
  const wallet = createWalletClient({ account: funder, chain: giwa, transport: http(RPC) });
  for (const r of runners) {
    const need = topUp(r.balance, target);
    if (need === 0n) { console.log(`  ${r.address}  already ≥ target`); continue; }
    if (DRY) { console.log(`  ${r.address}  would send ${eth(need)}`); continue; }
    try {
      const hash = await wallet.sendTransaction({ to: r.address, value: need });
      const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
      r.balance = await pub.getBalance({ address: r.address });
      console.log(`  ${r.address}  +${eth(need)}  ${rc.status}  ${hash}`);
    } catch (e) {
      console.log(`  ${r.address}  funding failed: ${e.shortMessage ?? e.message}`);
    }
  }
}

// ---- runs ---------------------------------------------------------------------------------------
const results = [];
const byAddress = new Map(runners.map((r) => [r.address, r]));
console.log('');
for (const run of plan) {
  const r = byAddress.get(run.runner);
  const card = cards.get(run.shortId);
  const tag = `#${run.index + 1} ${card.shortId} ${r.address.slice(0, 8)}…${run.amount ? ` amount ${run.amount}` : ''}`;
  if (r.exhausted) { results.push({ status: 'skipped' }); console.log(`${tag}: skipped (runner out of balance)`); continue; }
  const res = { status: 'ok', gasWei: 0n, valueWei: 0n };
  for (const [i, stage] of card.stages.entries()) {
    const st = card.stages.length > 1 ? ` stage ${i + 1}/${card.stages.length}` : '';
    const path = fillHref(stage.href, BASE, { amount: run.amount }).slice(BASE.length);
    const built = await apiRetry('POST', path, { account: r.address });
    if (!built.ok || !built.body?.transaction) {
      res.status = 'failed'; console.log(`${tag}${st}: build failed ${built.status} ${built.body?.error ?? ''}`); break;
    }
    const tx = built.body.transaction;
    if (tx.chainId !== GIWA_CHAIN_ID) { res.status = 'failed'; console.log(`${tag}${st}: built for chain ${tx.chainId}`); break; }
    const value = BigInt(tx.value ?? '0');
    let gas;
    let price;
    try {
      // A dry run estimates as if the runner were funded (state override), and reports the shortfall below.
      const override = DRY ? { stateOverride: [{ address: r.address, balance: parseEther('1') }] } : {};
      [gas, price] = await Promise.all([pub.estimateGas({ account: r.address, to: tx.to, data: tx.data, value, ...override }), pub.getGasPrice()]);
    } catch (e) {
      const msg = [e.shortMessage, e.details].filter(Boolean).join(': ') || e.message;
      if (/insufficient funds|exceeds the balance/i.test(msg)) {
        r.exhausted = true; res.status = 'skipped'; console.log(`${tag}${st}: runner cannot cover ${eth(value)} + gas — skipping this runner from now on`);
      } else { res.status = 'failed'; console.log(`${tag}${st}: gas estimate failed: ${msg}`); }
      break;
    }
    const worst = value + gas * price * 2n;
    r.balance = DRY ? r.balance : await pub.getBalance({ address: r.address });
    if (r.balance < worst && DRY) {
      console.log(`${tag}${st}: (balance ${eth(r.balance)} < ${eth(worst)}: a real run would skip this runner)`);
    } else if (r.balance < worst) {
      r.exhausted = true; res.status = 'skipped';
      console.log(`${tag}${st}: balance ${eth(r.balance)} < ${eth(worst)} — skipping this runner from now on`);
      break;
    }
    if (DRY) {
      console.log(`${tag}${st}: would send to ${tx.to} value ${eth(value)} gas ~${gas} @ ${price} wei (~${eth(gas * price)})${built.body.commission?.fee && built.body.commission.fee !== '0' ? ` fee ${eth(BigInt(built.body.commission.fee))}` : ''}`);
      res.gasWei += gas * price; res.valueWei += value;
      continue;
    }
    let receipt;
    let hash;
    try {
      const wallet = createWalletClient({ account: r.account, chain: giwa, transport: http(RPC) });
      hash = await wallet.sendTransaction({ to: tx.to, data: tx.data, value, gas: (gas * 12n) / 10n });
      receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    } catch (e) {
      res.status = 'failed'; console.log(`${tag}${st}: send failed: ${e.shortMessage ?? e.message}`); break;
    }
    res.gasWei += gasCost(receipt); res.valueWei += value;
    if (receipt.status !== 'success') { res.status = 'failed'; console.log(`${tag}${st}: reverted ${hash}`); break; }
    const claimBody = { shortId: card.shortId, txHash: hash, ...(card.stages.length > 1 ? { stage: i } : {}) };
    const claim = await apiRetry('POST', '/api/points/claim', claimBody);
    const kind = claim.ok ? classifyClaim(claim.body) : 'failed';
    // A multi-stage run reports its worst claim: failed > capped > already > credited.
    const rank = { credited: 0, already: 1, capped: 2, failed: 3 };
    if (!res.claim || rank[kind] > rank[res.claim]) res.claim = kind;
    const pts = claim.ok ? (claim.body.credited ?? []).map((c) => `${c.reason}+${c.points}`).join(',') : `${claim.status} ${claim.body?.error ?? ''}`;
    console.log(`${tag}${st}: ok ${hash} gas ${eth(gasCost(receipt))} claim ${kind}${pts ? ` (${pts})` : ''}${claim.body?.capped?.length ? ` [${claim.body.capped.join('; ')}]` : ''}`);
  }
  results.push(res);
  if (opts.paceMs && run !== plan[plan.length - 1]) await sleep(opts.paceMs);
}

const s = summarize(results);
console.log(`\nsummary${DRY ? ' (dry run, estimates)' : ''}: ok ${s.ok}, failed ${s.failed}, skipped ${s.skipped}; gas ${eth(s.gasWei)}; value sent ${eth(s.valueWei)}`);
if (!DRY) console.log(`claims: credited ${s.credited}, capped ${s.capped}, already ${s.already}, failed ${s.claimFailed}`);
console.log('Reminder: these are the team\'s own test transactions — never present them as user traction.');
process.exit(s.failed ? 1 : 0);
