/**
 * Pure helpers of test-runs.mjs (no network, no keys): argument parsing, run planning, href filling,
 * retry decisions, claim classification and gas accounting. test/regression/test-runs.test.ts
 * covers them. Docs: docs/handover/06-showcase-and-test-data.md.
 */

export const GIWA_CHAIN_ID = 91342;
/** Showcase defaults: "Tip the creator" (moves value) and "Mint a JEBI GOURD" (free). */
export const DEFAULT_CARDS = ['qpanskaf', 'cqkd3ecv'];
export const DEFAULT_AMOUNTS = ['0.0001', '0.0002', '0.0005'];
/** Claims are a write: 20 per IP per minute by default (JEBI_RATE_LIMIT_WRITE_PER_MIN). 4 s keeps well under. */
export const DEFAULT_PACE_MS = 4000;
export const DEFAULT_FUND_TARGET = '0.002';
/** Server default JEBI_POINTS_DAILY_PER_ACCOUNT_PER_CARD: credited runs per runner per card per 24 h. */
export const PER_RUNNER_PER_CARD_DAILY = 2;

const KEY_RE = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SHORT_ID_RE = /^[0-9a-z]{4,16}$/;
const AMOUNT_RE = /^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/;

export class UsageError extends Error {}

/**
 * Parses `<baseUrl> [--runs N] [--cards a,b] [--amounts x,y] [--pace ms] [--dry-run]
 * [--fund-from] [--fund-target ETH] [--addresses a,b] [--rpc URL]`.
 */
export function parseArgs(argv) {
  const o = {
    base: '', runs: undefined, cards: [...DEFAULT_CARDS], amounts: [...DEFAULT_AMOUNTS], paceMs: DEFAULT_PACE_MS,
    dryRun: false, fundFrom: false, fundTarget: DEFAULT_FUND_TARGET, addresses: [], rpc: undefined,
  };
  const list = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case '--runs': {
        const v = val();
        if (!/^\d{1,5}$/.test(v) || Number(v) < 1) throw new UsageError('--runs must be a positive integer');
        o.runs = Number(v);
        break;
      }
      case '--cards':
        o.cards = list(val());
        if (!o.cards.length || o.cards.some((c) => !SHORT_ID_RE.test(c))) throw new UsageError('--cards must be shortIds (a-z, 0-9)');
        break;
      case '--amounts':
        o.amounts = list(val());
        if (!o.amounts.length || o.amounts.some((x) => !AMOUNT_RE.test(x) || Number(x) <= 0)) throw new UsageError('--amounts must be positive decimal numbers');
        break;
      case '--pace': {
        const v = val();
        if (!/^\d{1,7}$/.test(v)) throw new UsageError('--pace must be milliseconds');
        o.paceMs = Number(v);
        break;
      }
      case '--fund-target': {
        const v = val();
        if (!AMOUNT_RE.test(v) || Number(v) <= 0 || Number(v) > 0.1) throw new UsageError('--fund-target must be an ETH amount in (0, 0.1]');
        o.fundTarget = v;
        break;
      }
      case '--addresses':
        o.addresses = list(val());
        if (o.addresses.some((x) => !ADDRESS_RE.test(x))) throw new UsageError('--addresses must be 0x addresses');
        break;
      case '--rpc':
        o.rpc = val();
        break;
      case '--dry-run': o.dryRun = true; break;
      case '--fund-from': o.fundFrom = true; break;
      default:
        if (a.startsWith('--')) throw new UsageError(`unknown option ${a}`);
        if (o.base) throw new UsageError(`unexpected argument ${a}`);
        o.base = a;
    }
  }
  if (!o.base) throw new UsageError('missing <baseUrl>');
  let u;
  try { u = new URL(o.base); } catch { throw new UsageError('baseUrl must be a URL'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) {
    throw new UsageError('baseUrl must be https (http only for localhost)');
  }
  o.base = o.base.replace(/\/+$/, '');
  if (o.addresses.length && !o.dryRun) throw new UsageError('--addresses is only for --dry-run (real runs sign with RUNNER_KEYS)');
  return o;
}

/** RUNNER_KEYS / FUNDER_KEY values → validated keys. Errors never contain the value. */
export function parseKeys(raw, name = 'RUNNER_KEYS') {
  const keys = String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const [i, k] of keys.entries()) {
    if (!KEY_RE.test(k)) throw new UsageError(`${name}: entry ${i + 1} is not 0x + 64 hex`);
  }
  if (new Set(keys.map((k) => k.toLowerCase())).size !== keys.length) throw new UsageError(`${name}: duplicate key`);
  return keys;
}

/**
 * The run list: `runs` entries, cards round-robin, runners round-robin per card cycle, and the
 * amounts round-robin over the runs that need one.
 */
export function planRuns({ runs, cards, amounts, runners, needsAmount = (_shortId) => true }) {
  if (!runners.length) throw new UsageError('no runners');
  const total = runs ?? runners.length * cards.length * PER_RUNNER_PER_CARD_DAILY;
  const out = [];
  let amountIdx = 0;
  for (let i = 0; i < total; i++) {
    const shortId = cards[i % cards.length];
    const runner = runners[Math.floor(i / cards.length) % runners.length];
    const amount = needsAmount(shortId) ? amounts[amountIdx++ % amounts.length] : undefined;
    out.push({ index: i, runner, shortId, amount });
  }
  return out;
}

/** (runner, card) pairs planned beyond the per-card daily credit: those runs land on chain but earn no points. */
export function overCap(plan, cap = PER_RUNNER_PER_CARD_DAILY) {
  const n = new Map();
  for (const r of plan) {
    const k = `${r.runner}|${r.shortId}`;
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  return [...n].filter(([, c]) => c > cap).map(([k, c]) => ({ runner: k.split('|')[0], shortId: k.split('|')[1], runs: c, over: c - cap }));
}

/**
 * The call href from GET /api/calls → a URL on `base` (the server we talk to) with its {placeholders}
 * filled. Only {amount} is supported; any other placeholder is an error.
 */
export function fillHref(href, base, values) {
  const missing = [];
  const filled = href.replace(/\{(\w+)\}/g, (_m, k) => {
    if (k !== 'amount' || values.amount === undefined) { missing.push(k); return ''; }
    return encodeURIComponent(values.amount);
  });
  if (missing.length) throw new UsageError(`card needs parameter(s) this script cannot fill: ${missing.join(', ')}`);
  const u = new URL(filled);
  return `${base}${u.pathname}${u.search}`;
}

/** What a stage metadata says about running it from a plain EOA: null = fine, else the reason. */
export function unsupportedStage(stage, link) {
  if (!stage) return 'no stage metadata';
  if (stage.chainId !== GIWA_CHAIN_ID) return `stage runs on chain ${stage.chainId} (only GIWA Sepolia ${GIWA_CHAIN_ID})`;
  if (stage.approve?.length) return 'stage needs token approvals';
  const params = (link?.parameters ?? []).map((p) => p.name).filter((n) => n !== 'amount');
  if (params.length) return `stage needs parameter(s) ${params.join(', ')}`;
  return null;
}

/** Retry decision for an HTTP reply: 429, 5xx and "receipt not available yet" (409) are transient. */
export function isTransient(status, body) {
  if (status === 429 || status >= 500) return true;
  if (status === 409 && /not available yet/i.test(String(body?.error ?? ''))) return true;
  return false;
}

/** Wait before retry `attempt` (0-based): Retry-After seconds when given, else exponential from 2 s, max 60 s. */
export function backoffMs(attempt, retryAfter) {
  const ra = Number(retryAfter);
  if (Number.isFinite(ra) && ra > 0) return Math.min(ra, 120) * 1000;
  return Math.min(2000 * 2 ** attempt, 60_000);
}

/** credited = the executor got points; capped = recorded but a daily limit cut the credit; already = claimed before. */
export function classifyClaim(body) {
  if (body?.alreadyClaimed) return 'already';
  const exec = (body?.credited ?? []).some((c) => c.reason === 'execute' && c.points > 0);
  if (exec && !(body?.capped ?? []).length) return 'credited';
  return 'capped';
}

/** Gas paid for a receipt (wei): L2 execution + the OP-stack L1 data fee when the node reports it. */
export function gasCost(receipt) {
  const used = BigInt(receipt.gasUsed ?? 0n);
  const price = BigInt(receipt.effectiveGasPrice ?? 0n);
  const l1 = receipt.l1Fee === undefined || receipt.l1Fee === null ? 0n : BigInt(receipt.l1Fee);
  return used * price + l1;
}

/** Top-up needed to bring `balance` to `target` (wei), 0 when already there. */
export function topUp(balance, target) {
  return balance >= target ? 0n : target - balance;
}

/** Totals for the summary line. */
export function summarize(results) {
  const s = { ok: 0, failed: 0, skipped: 0, gasWei: 0n, valueWei: 0n, credited: 0, capped: 0, already: 0, claimFailed: 0 };
  for (const r of results) {
    if (r.status === 'ok') s.ok++;
    else if (r.status === 'skipped') s.skipped++;
    else s.failed++;
    s.gasWei += r.gasWei ?? 0n;
    s.valueWei += r.valueWei ?? 0n;
    if (r.claim === 'credited') s.credited++;
    else if (r.claim === 'capped') s.capped++;
    else if (r.claim === 'already') s.already++;
    else if (r.claim === 'failed') s.claimFailed++;
  }
  return s;
}
