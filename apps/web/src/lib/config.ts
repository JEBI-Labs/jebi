/**
 * Server configuration, parsed and validated ONCE (production-readiness: "config validation at
 * boot"). Pure: `loadConfig(env)` never throws. A malformed value turns its feature OFF and is
 * reported in `problems` (logged loudly at startup and shown by GET /api/health), instead of
 * crashing every route that happens to import the module.
 *
 * Secrets (relayer and paymaster keys) are kept only as the raw string needed to build the account
 * and are never logged, returned or included in `problems`.
 */
import { isAddress, type Hex } from 'viem';
import { DEFAULT_FEE_BPS, KPROOF, MAX_FEE_BPS, type RouterConfig } from '@jebi/core';

export interface SponsorPolicy {
  perWalletDaily: number;
  globalDaily: number;
  requireDojang: boolean;
  /** Refuse (sponsorship paused) when the relayer holds less than this, in wei. */
  minRelayerBalance: bigint;
  /** Longest accepted signature lifetime, seconds. */
  maxDeadlineSeconds: number;
  /** Seconds between two sponsored calls of one wallet (failed attempts count too). */
  cooldownSeconds: number;
  /** Fixed gas limit of every relayed call (web audit S-1: a hostile recipient cannot burn more). */
  gasLimit: bigint;
}

export interface RelayerTxPolicy {
  /** Highest maxFeePerGas the relayer ever pays (wei). */
  maxFeePerGas: bigint;
  /** Priority fee the relayer offers (wei), capped by maxFeePerGas. */
  tip: bigint;
  /** More unmined relayer transactions than this → sponsorship paused. */
  maxPending: number;
  /** A transaction unmined for this long is replaced with higher fees (then marked stuck). */
  stuckSeconds: number;
  /** Replacements before a transaction is marked stuck (sponsorship then pauses). */
  maxReplacements: number;
}

export interface PaymasterLimits {
  perWalletDaily: number;
  globalDaily: number;
  requireDojang: boolean;
  /** Highest maxPriorityFeePerGas signed for (wei); maxFeePerGas ≤ 2 × basefee + this. */
  tipCap: bigint;
  /** Absolute ceiling on maxFeePerGas (wei), whatever the basefee does. */
  maxFeeCeiling: bigint;
  /** Worst-case charge of one operation to the deposit (all gas limits × maxFeePerGas), wei. */
  maxOpCostWei: bigint;
  /** Lifetime of a paymaster signature (validUntil = now + this), seconds. */
  ttlSeconds: number;
  /** Refuse to sign while the EntryPoint deposit is below this (wei). */
  minDeposit: bigint;
}

/** EntryPoint v0.9 (lib/reserve-v09.ts): the shared limits plus those that free passkey accounts need. */
export interface PaymasterV09Limits extends PaymasterLimits {
  /** Signatures that create an account, overall per rolling 24 h. */
  newAccountsDaily: number;
  /** Signatures per client network (IPv4 address, IPv6 /64) per 24 h, in memory. */
  perIpDaily: number;
  /** Sum of the worst-case charges signed for per rolling 24 h, wei. */
  dailyBudgetWei: bigint;
}

export interface PointsLimits {
  /** Execute credits per account per rolling 24 h. */
  perAccountDaily: number;
  /** Execute credits per account per card per 24 h. */
  perAccountPerCardDaily: number;
  /** Execute credits for free (no value moved) steps per account per 24 h. */
  freePerAccountDaily: number;
  /** Creator credits per card per 24 h. */
  perCardDaily: number;
  /** Creator credits per creator per 24 h, all cards together. */
  perCreatorDaily: number;
  /**
   * Card creation bonuses (+20) per creator per 24 h. JEBI-verified creators (JEBI_VERIFIED_CREATORS)
   * have no such limit, and may also earn it on cards identical to one already paid.
   */
  cardCreatePerCreatorDaily: number;
}

export interface RateLimits {
  enabled: boolean;
  /** Write requests per IP per minute (POST endpoints). */
  writePerMinute: number;
  /** RPC-backed read requests per IP per minute. */
  readPerMinute: number;
  /** Write requests per account (wallet) per minute. */
  accountPerMinute: number;
}

/** The home page hero's cards (lib/featured.ts). All empty = the hero ranks every card by runs. */
export interface FeaturedConfig {
  /** Card short ids dealt first, in this order. */
  cards: string[];
  /** Lowercase official creator addresses: their other cards follow the listed ones, newest first. */
  creators: string[];
  /** Card short ids never dealt in the hero (they stay on /explore and at their link). */
  exclude: string[];
}

export interface ConfigProblem { feature: string; message: string }

export interface ServerConfig {
  baseUrl: string;
  rpc: { giwa?: string; fallback?: string; sepolia?: string; timeoutMs: number };
  demoAttestations: Record<string, Hex>;
  stampSchemaUid: Hex;
  router?: RouterConfig;
  registry?: Hex;
  relayerKey?: Hex;
  sponsor?: SponsorPolicy;
  relayerTx: RelayerTxPolicy;
  paymaster?: { address: Hex; signerKey: Hex; limits: PaymasterLimits };
  /** The private bundler: needs the relayer and the paymaster, and JEBI_BUNDLER not "false". */
  bundler: boolean;
  /** EntryPoint v0.9, next to the v0.8 paymaster above. */
  paymasterV09?: { address: Hex; signerKey: Hex; limits: PaymasterV09Limits };
  /** The public bundler JEBI forwards its own v0.9 operations to. Unset = submission off. */
  bundlerV09Url?: string;
  points: PointsLimits;
  rateLimits: RateLimits;
  maxBodyBytes: number;
  featured: FeaturedConfig;
  /** JEBI_PASSKEY: "Continue with a passkey" on card pages, for passkeys of this RP ID. Unset = off. */
  passkey?: { rpId: string };
  /** JEBI_WALLETCONNECT_PROJECT_ID: the MCP tool `wallet_test`, a trial (lib/mcp/wallet-trial.ts). A public id. Unset = off. */
  walletConnectProjectId?: string;
  /** JEBI_KPROOF_SIGNER_KEY: cards that need a KProof proof (lib/kproof.ts). Unset = off. */
  kproof?: { signerKey: Hex; relayUrl: string };
  /** JEBI_VERIFIED_CREATORS, lowercase: creators JEBI vetted (not DOJANG). */
  verifiedCreators: string[];
  problems: ConfigProblem[];
}

const KEY_RE = /^0x[0-9a-fA-F]{64}$/;
const B32_RE = /^0x[0-9a-fA-F]{64}$/;

export const DEFAULT_SPONSOR_POLICY: SponsorPolicy = {
  perWalletDaily: 3, globalDaily: 200, requireDojang: true, minRelayerBalance: 500_000_000_000_000n,
  maxDeadlineSeconds: 3600, cooldownSeconds: 30, gasLimit: 150_000n,
};

export const DEFAULT_RELAYER_TX: RelayerTxPolicy = {
  maxFeePerGas: 20_000_000n, tip: 1_000_000n, maxPending: 4, stuckSeconds: 90, maxReplacements: 3,
};

export const DEFAULT_PAYMASTER_LIMITS: PaymasterLimits = {
  perWalletDaily: 2, globalDaily: 50, requireDojang: false,
  tipCap: 2_000_000n, maxFeeCeiling: 20_000_000n, maxOpCostWei: 10_000_000_000_000n,
  ttlSeconds: 120, minDeposit: 500_000_000_000_000n,
};

/** The longest v0.9 signature lifetime accepted: an operation's outcome is known soon after it ends. */
export const MAX_V09_TTL_SECONDS = 600;
export const DEFAULT_PAYMASTER_V09_LIMITS: PaymasterV09Limits = {
  ...DEFAULT_PAYMASTER_LIMITS, newAccountsDaily: 25, perIpDaily: 20, dailyBudgetWei: 200_000_000_000_000n,
};

export const DEFAULT_POINTS_LIMITS: PointsLimits = {
  perAccountDaily: 20, perAccountPerCardDaily: 2, freePerAccountDaily: 5, perCardDaily: 20, perCreatorDaily: 50, cardCreatePerCreatorDaily: 3,
};

export const DEFAULT_RATE_LIMITS: RateLimits = { enabled: true, writePerMinute: 20, readPerMinute: 120, accountPerMinute: 10 };

const off = /^(false|0|no|off)$/i;

/** Card short ids as the site issues them (POST /api/blinks: 8 of 0-9a-z), with room for older ones. */
export const SHORT_ID_RE = /^[0-9a-z]{4,16}$/;
/** Entries kept per JEBI_FEATURED_* list (the hero deals 12 cards; GET /api/cards pages at most 50). */
export const MAX_FEATURED = 100;

export function loadConfig(env: Record<string, string | undefined>): ServerConfig {
  const problems: ConfigProblem[] = [];
  const str = (k: string) => env[k]?.trim() || undefined;
  const bad = (feature: string, message: string) => { problems.push({ feature, message }); };
  /** Integer ≥ 0, or the default with a problem recorded against `feature`. */
  const int = (k: string, d: number, feature: string, max = Number.MAX_SAFE_INTEGER): number => {
    const v = str(k);
    if (v === undefined) return d;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > max) { bad(feature, `${k} must be an integer between 0 and ${max}`); return NaN; }
    return n;
  };
  const wei = (k: string, d: bigint, feature: string): bigint | null => {
    const v = str(k);
    if (v === undefined) return d;
    if (!/^\d{1,40}$/.test(v)) { bad(feature, `${k} must be a whole number of wei`); return null; }
    return BigInt(v);
  };
  const bool = (k: string, d: boolean) => { const v = str(k); return v === undefined ? d : !off.test(v); };
  const url = (k: string, feature: string): string | undefined => {
    const v = str(k);
    if (!v) return undefined;
    try {
      const u = new URL(v);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
      return v;
    } catch { bad(feature, `${k} is not an http(s) URL`); return undefined; }
  };

  // ---- always on ------------------------------------------------------------------------------
  let baseUrl = str('NEXT_PUBLIC_BASE_URL') ?? 'http://localhost:3000';
  try { baseUrl = new URL(baseUrl).origin; } catch { bad('site', 'NEXT_PUBLIC_BASE_URL is not a URL'); baseUrl = 'http://localhost:3000'; }
  const timeoutMs = int('JEBI_RPC_TIMEOUT_MS', 8000, 'rpc', 120_000);
  const rpc = {
    giwa: url('GIWA_RPC', 'rpc'), fallback: url('GIWA_RPC_FALLBACK', 'rpc'), sepolia: url('SEPOLIA_RPC', 'rpc'),
    timeoutMs: Number.isNaN(timeoutMs) ? 8000 : timeoutMs,
  };

  let demoAttestations: Record<string, Hex> = {};
  const demo = str('DEMO_ATTESTATIONS_JSON');
  if (demo) {
    try {
      const parsed = JSON.parse(demo) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      for (const [a, uid] of Object.entries(parsed as Record<string, unknown>)) {
        if (!isAddress(a) || typeof uid !== 'string' || !B32_RE.test(uid)) throw new Error('entries must be address → bytes32');
        demoAttestations[a.toLowerCase()] = uid as Hex;
      }
    } catch (e) {
      bad('dojang-demo', `DEMO_ATTESTATIONS_JSON ignored: ${(e as Error).message}`);
      demoAttestations = {};
    }
  }
  let stampSchemaUid = (str('STAMP_SCHEMA_UID') ?? `0x${'0'.repeat(64)}`) as Hex;
  if (!B32_RE.test(stampSchemaUid)) { bad('stamp', 'STAMP_SCHEMA_UID is not a bytes32'); stampSchemaUid = `0x${'0'.repeat(64)}`; }

  // ---- router ---------------------------------------------------------------------------------
  let router: RouterConfig | undefined;
  const routerAddr = str('JEBI_ROUTER');
  if (routerAddr) {
    const feeRaw = str('JEBI_FEE_BPS');
    const fee = feeRaw === undefined ? DEFAULT_FEE_BPS : Number(feeRaw);
    if (!isAddress(routerAddr)) bad('router', 'JEBI_ROUTER is not an address: router OFF, calls are built directly');
    else if (!Number.isInteger(fee) || fee < 0 || fee > MAX_FEE_BPS) bad('router', `JEBI_FEE_BPS must be 0–${MAX_FEE_BPS}: router OFF`);
    else router = { address: routerAddr as Hex, feeBps: fee };
  }
  if (str('JEBI_ROUTER_V2')) bad('router', 'JEBI_ROUTER_V2 is set but ignored: there is one router now (JEBI_ROUTER). Remove the variable.');

  let registry: Hex | undefined;
  const reg = str('JEBI_REGISTRY');
  if (reg) {
    if (isAddress(reg)) registry = reg as Hex;
    else bad('registry', 'JEBI_REGISTRY is not an address: registry OFF (blocks report the seed only)');
  }

  // ---- relayer + sponsorship --------------------------------------------------------------------
  let relayerKey: Hex | undefined;
  let sponsor: SponsorPolicy | undefined;
  const rk = str('JEBI_RELAYER_KEY');
  if (rk) {
    if (!KEY_RE.test(rk)) bad('sponsorship', 'JEBI_RELAYER_KEY is malformed (expected 0x + 64 hex): sponsorship and bundler OFF');
    else relayerKey = rk as Hex;
  }
  const d = DEFAULT_SPONSOR_POLICY;
  const pol = {
    perWalletDaily: int('JEBI_SPONSOR_DAILY_PER_WALLET', d.perWalletDaily, 'sponsorship', 1000),
    globalDaily: int('JEBI_SPONSOR_DAILY_GLOBAL', d.globalDaily, 'sponsorship', 1_000_000),
    cooldownSeconds: int('JEBI_SPONSOR_COOLDOWN_SECONDS', d.cooldownSeconds, 'sponsorship', 86_400),
    gasLimit: int('JEBI_SPONSOR_GAS_LIMIT', Number(d.gasLimit), 'sponsorship', 1_000_000),
    minRelayerBalance: wei('JEBI_RELAYER_MIN_BALANCE_WEI', d.minRelayerBalance, 'sponsorship'),
  };
  const sponsorBroken = Object.values(pol).some((v) => v === null || (typeof v === 'number' && Number.isNaN(v)));
  if (relayerKey && !sponsorBroken) {
    sponsor = {
      perWalletDaily: pol.perWalletDaily, globalDaily: pol.globalDaily, cooldownSeconds: pol.cooldownSeconds,
      gasLimit: BigInt(pol.gasLimit), minRelayerBalance: pol.minRelayerBalance as bigint,
      requireDojang: bool('JEBI_SPONSOR_REQUIRE_DOJANG', true), maxDeadlineSeconds: d.maxDeadlineSeconds,
    };
  } else if (relayerKey && sponsorBroken) {
    bad('sponsorship', 'sponsorship OFF until the JEBI_SPONSOR_* / JEBI_RELAYER_* values above are fixed');
  }

  const rt = DEFAULT_RELAYER_TX;
  const rtv = {
    maxFeePerGas: wei('JEBI_RELAYER_MAX_FEE_WEI', rt.maxFeePerGas, 'relayer'),
    tip: wei('JEBI_RELAYER_TIP_WEI', rt.tip, 'relayer'),
    maxPending: int('JEBI_RELAYER_MAX_PENDING', rt.maxPending, 'relayer', 100),
    stuckSeconds: int('JEBI_RELAYER_STUCK_SECONDS', rt.stuckSeconds, 'relayer', 86_400),
  };
  const relayerTx: RelayerTxPolicy = {
    maxFeePerGas: rtv.maxFeePerGas ?? rt.maxFeePerGas, tip: rtv.tip ?? rt.tip,
    maxPending: Number.isNaN(rtv.maxPending) ? rt.maxPending : rtv.maxPending,
    stuckSeconds: Number.isNaN(rtv.stuckSeconds) ? rt.stuckSeconds : rtv.stuckSeconds,
    maxReplacements: rt.maxReplacements,
  };

  // ---- paymaster ------------------------------------------------------------------------------
  let paymaster: ServerConfig['paymaster'];
  const pmAddr = str('JEBI_PAYMASTER');
  const pmKey = str('JEBI_PAYMASTER_SIGNER_KEY');
  if (pmAddr && pmKey) {
    const p = DEFAULT_PAYMASTER_LIMITS;
    const v = {
      perWalletDaily: int('JEBI_PAYMASTER_DAILY_PER_WALLET', p.perWalletDaily, 'paymaster', 1000),
      globalDaily: int('JEBI_PAYMASTER_DAILY_GLOBAL', p.globalDaily, 'paymaster', 1_000_000),
      ttlSeconds: int('JEBI_PAYMASTER_TTL_SECONDS', p.ttlSeconds, 'paymaster', 3600),
      tipCap: wei('JEBI_PAYMASTER_TIP_CAP_WEI', p.tipCap, 'paymaster'),
      maxFeeCeiling: wei('JEBI_PAYMASTER_MAX_FEE_WEI', p.maxFeeCeiling, 'paymaster'),
      maxOpCostWei: wei('JEBI_PAYMASTER_MAX_OP_COST_WEI', p.maxOpCostWei, 'paymaster'),
      minDeposit: wei('JEBI_PAYMASTER_MIN_DEPOSIT_WEI', p.minDeposit, 'paymaster'),
    };
    const broken = Object.values(v).some((x) => x === null || (typeof x === 'number' && Number.isNaN(x)));
    if (!isAddress(pmAddr)) bad('paymaster', 'JEBI_PAYMASTER is not an address: paymaster and bundler OFF');
    else if (!KEY_RE.test(pmKey)) bad('paymaster', 'JEBI_PAYMASTER_SIGNER_KEY is malformed (expected 0x + 64 hex): paymaster and bundler OFF');
    else if (broken) bad('paymaster', 'paymaster OFF until the JEBI_PAYMASTER_* values above are fixed');
    else if ((v.ttlSeconds as number) < 30) bad('paymaster', 'JEBI_PAYMASTER_TTL_SECONDS must be at least 30: paymaster OFF');
    else {
      paymaster = {
        address: pmAddr as Hex, signerKey: pmKey as Hex,
        limits: {
          perWalletDaily: v.perWalletDaily, globalDaily: v.globalDaily, ttlSeconds: v.ttlSeconds,
          tipCap: v.tipCap!, maxFeeCeiling: v.maxFeeCeiling!, maxOpCostWei: v.maxOpCostWei!, minDeposit: v.minDeposit!,
          requireDojang: bool('JEBI_SPONSOR_REQUIRE_DOJANG', true),
        },
      };
    }
  } else if (pmAddr || pmKey) {
    // One of the two alone is a normal "off" state (render.yaml ships the address without the key).
  }
  const bundler = !!paymaster && !!relayerKey && bool('JEBI_BUNDLER', true);

  // ---- paymaster on EntryPoint v0.9 -------------------------------------------------------------
  let paymasterV09: ServerConfig['paymasterV09'];
  const pm9 = str('JEBI_PAYMASTER_V09');
  const pm9Key = str('JEBI_PAYMASTER_V09_SIGNER_KEY');
  if (pm9 && pm9Key) { // one of the two alone is "off", as for v0.8
    const f = 'paymaster-v09';
    const p = DEFAULT_PAYMASTER_V09_LIMITS;
    const n = {
      perWalletDaily: int('JEBI_PAYMASTER_V09_DAILY_PER_ACCOUNT', p.perWalletDaily, f, 1000),
      globalDaily: int('JEBI_PAYMASTER_V09_DAILY_GLOBAL', p.globalDaily, f, 1_000_000),
      newAccountsDaily: int('JEBI_PAYMASTER_V09_DAILY_NEW_ACCOUNTS', p.newAccountsDaily, f, 1_000_000),
      perIpDaily: int('JEBI_PAYMASTER_V09_DAILY_PER_IP', p.perIpDaily, f, 1_000_000),
      ttlSeconds: int('JEBI_PAYMASTER_V09_TTL_SECONDS', p.ttlSeconds, f, MAX_V09_TTL_SECONDS),
    };
    const w = {
      dailyBudgetWei: wei('JEBI_PAYMASTER_V09_DAILY_BUDGET_WEI', p.dailyBudgetWei, f),
      tipCap: wei('JEBI_PAYMASTER_V09_TIP_CAP_WEI', p.tipCap, f),
      maxFeeCeiling: wei('JEBI_PAYMASTER_V09_MAX_FEE_WEI', p.maxFeeCeiling, f),
      maxOpCostWei: wei('JEBI_PAYMASTER_V09_MAX_OP_COST_WEI', p.maxOpCostWei, f),
      minDeposit: wei('JEBI_PAYMASTER_V09_MIN_DEPOSIT_WEI', p.minDeposit, f),
    };
    if (!isAddress(pm9)) bad(f, 'JEBI_PAYMASTER_V09 is not an address: v0.9 sponsorship OFF');
    else if (pmAddr && pm9.toLowerCase() === pmAddr.toLowerCase()) bad(f, 'JEBI_PAYMASTER_V09 is the v0.8 paymaster (JEBI_PAYMASTER): v0.9 sponsorship OFF');
    else if (!KEY_RE.test(pm9Key)) bad(f, 'JEBI_PAYMASTER_V09_SIGNER_KEY is malformed (expected 0x + 64 hex): v0.9 sponsorship OFF');
    else if (Object.values(n).some(Number.isNaN) || Object.values(w).some((x) => x === null)) bad(f, 'v0.9 sponsorship OFF until the JEBI_PAYMASTER_V09_* values above are fixed');
    else if (n.ttlSeconds < 60) bad(f, 'JEBI_PAYMASTER_V09_TTL_SECONDS must be at least 60: v0.9 sponsorship OFF');
    else if (w.maxOpCostWei! > 1_000_000_000_000_000_000n) bad(f, 'JEBI_PAYMASTER_V09_MAX_OP_COST_WEI must be at most 1 ETH: v0.9 sponsorship OFF');
    else {
      paymasterV09 = {
        address: pm9 as Hex, signerKey: pm9Key as Hex,
        limits: { ...n, ...(w as { [K in keyof typeof w]: bigint }), requireDojang: bool('JEBI_PAYMASTER_V09_REQUIRE_DOJANG', false) },
      };
    }
  }
  let bundlerV09Url = url('JEBI_BUNDLER_V09_URL', 'bundler-v09');
  if (bundlerV09Url && !/^https:/i.test(bundlerV09Url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(bundlerV09Url)) {
    bad('bundler-v09', 'JEBI_BUNDLER_V09_URL must be https: v0.9 submission OFF');
    bundlerV09Url = undefined;
  }

  // ---- points, rate limits, bodies ---------------------------------------------------------------
  const pd = DEFAULT_POINTS_LIMITS;
  const pv = {
    perAccountDaily: int('JEBI_POINTS_DAILY_PER_ACCOUNT', pd.perAccountDaily, 'points', 10_000),
    perAccountPerCardDaily: int('JEBI_POINTS_DAILY_PER_ACCOUNT_PER_CARD', pd.perAccountPerCardDaily, 'points', 10_000),
    freePerAccountDaily: int('JEBI_POINTS_FREE_DAILY_PER_ACCOUNT', pd.freePerAccountDaily, 'points', 10_000),
    perCardDaily: int('JEBI_POINTS_DAILY_PER_CARD', pd.perCardDaily, 'points', 100_000),
    perCreatorDaily: int('JEBI_POINTS_DAILY_PER_CREATOR', pd.perCreatorDaily, 'points', 100_000),
    cardCreatePerCreatorDaily: int('JEBI_POINTS_CARD_CREATE_DAILY_PER_CREATOR', pd.cardCreatePerCreatorDaily, 'points', 10_000),
  };
  const points = Object.fromEntries(Object.entries(pv).map(([k, v]) => [k, Number.isNaN(v) ? pd[k as keyof PointsLimits] : v])) as unknown as PointsLimits;

  const rd = DEFAULT_RATE_LIMITS;
  const rv = {
    writePerMinute: int('JEBI_RATE_LIMIT_WRITE_PER_MIN', rd.writePerMinute, 'rate-limit', 100_000),
    readPerMinute: int('JEBI_RATE_LIMIT_READ_PER_MIN', rd.readPerMinute, 'rate-limit', 100_000),
    accountPerMinute: int('JEBI_RATE_LIMIT_ACCOUNT_PER_MIN', rd.accountPerMinute, 'rate-limit', 100_000),
  };
  const rateLimits: RateLimits = {
    enabled: bool('JEBI_RATE_LIMIT', true),
    writePerMinute: Number.isNaN(rv.writePerMinute) ? rd.writePerMinute : rv.writePerMinute,
    readPerMinute: Number.isNaN(rv.readPerMinute) ? rd.readPerMinute : rv.readPerMinute,
    accountPerMinute: Number.isNaN(rv.accountPerMinute) ? rd.accountPerMinute : rv.accountPerMinute,
  };
  const mb = int('JEBI_MAX_BODY_BYTES', 32_768, 'site', 1_048_576);
  const maxBodyBytes = Number.isNaN(mb) || mb < 1024 ? 32_768 : mb;

  // ---- featured cards (home page hero) ----------------------------------------------------------
  /** Comma- or space-separated entries; a malformed one is skipped with a problem, the rest kept. */
  const list = (k: string, ok: (v: string) => boolean, what: string): string[] => {
    const out: string[] = [];
    for (const raw of (str(k) ?? '').split(/[\s,]+/)) {
      if (!raw) continue;
      const v = raw.toLowerCase();
      if (!ok(v)) { bad('featured', `${k}: "${raw.slice(0, 50)}" is not ${what}, ignored`); continue; }
      if (!out.includes(v)) out.push(v);
    }
    if (out.length > MAX_FEATURED) { bad('featured', `${k}: only the first ${MAX_FEATURED} entries are used`); out.length = MAX_FEATURED; }
    return out;
  };
  /**
   * JEBI-verified creators (JEBI's own vetting, not DOJANG): no daily limit on creation bonuses, and
   * bonuses on duplicate cards too. Comma- or space-separated addresses; no cap on the count.
   */
  const verifiedCreators: string[] = [];
  for (const raw of (str('JEBI_VERIFIED_CREATORS') ?? '').split(/[\s,]+/)) {
    if (!raw) continue;
    const v = raw.toLowerCase();
    if (!isAddress(v)) { bad('points', `JEBI_VERIFIED_CREATORS: "${raw.slice(0, 50)}" is not an address, ignored`); continue; }
    if (!verifiedCreators.includes(v)) verifiedCreators.push(v);
  }

  const featured: FeaturedConfig = {
    cards: list('JEBI_FEATURED_CARDS', (v) => SHORT_ID_RE.test(v), 'a card short id'),
    creators: list('JEBI_FEATURED_CREATORS', (v) => isAddress(v), 'an address'),
    exclude: list('JEBI_FEATURED_EXCLUDE', (v) => SHORT_ID_RE.test(v), 'a card short id'),
  };

  // ---- passkey accounts (card page) ---------------------------------------------------------------
  let passkey: ServerConfig['passkey'];
  if (bool('JEBI_PASSKEY', false)) {
    let host = '';
    try { host = new URL(baseUrl).hostname; } catch { /* reported below */ }
    const rpId = (str('JEBI_PASSKEY_RP_ID') ?? host).toLowerCase();
    // Browsers accept only the site's host or a registrable parent of it.
    if (!host || !/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(rpId) || (host !== rpId && !host.endsWith(`.${rpId}`)) || (rpId !== 'localhost' && !rpId.includes('.'))) {
      bad('passkey', 'JEBI_PASSKEY_RP_ID must be the host of NEXT_PUBLIC_BASE_URL or a parent domain of it: passkeys OFF');
    } else if (!paymasterV09 || !bundlerV09Url) {
      bad('passkey', 'JEBI_PASSKEY needs JEBI_PAYMASTER_V09, JEBI_PAYMASTER_V09_SIGNER_KEY and JEBI_BUNDLER_V09_URL: passkeys OFF');
    } else passkey = { rpId };
  }

  const walletConnect = str('JEBI_WALLETCONNECT_PROJECT_ID');
  const walletConnectProjectId = walletConnect && /^[0-9a-f]{32}$/i.test(walletConnect) ? walletConnect : undefined;
  if (walletConnect && !walletConnectProjectId) bad('walletconnect', 'JEBI_WALLETCONNECT_PROJECT_ID must be 32 hexadecimal characters: the wallet test is OFF');

  // ---- KProof (cards for people who proved their age) -----------------------------------------------
  let kproof: ServerConfig['kproof'];
  const kpKey = str('JEBI_KPROOF_SIGNER_KEY');
  const kpRelay = url('JEBI_KPROOF_RELAY_URL', 'kproof') ?? KPROOF.relayUrl;
  if (kpKey) {
    if (!KEY_RE.test(kpKey)) bad('kproof', 'JEBI_KPROOF_SIGNER_KEY is malformed (expected 0x + 64 hex): KProof cards OFF');
    else if (!/^https:/i.test(kpRelay) && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(kpRelay)) bad('kproof', 'JEBI_KPROOF_RELAY_URL must be https: KProof cards OFF');
    else kproof = { signerKey: kpKey as Hex, relayUrl: kpRelay.replace(/\/+$/, '') };
  }

  return {
    baseUrl, rpc, demoAttestations, stampSchemaUid, router, registry, relayerKey, sponsor, relayerTx,
    paymaster, bundler, paymasterV09, bundlerV09Url, points, verifiedCreators, rateLimits, maxBodyBytes, featured, passkey, walletConnectProjectId, kproof, problems,
  };
}

/** Feature flags for GET /api/health (no values, no secrets). */
export function featureFlags(c: ServerConfig) {
  return {
    passkey: !!c.passkey, kproof: !!c.kproof,
    router: !!c.router, registry: !!c.registry, sponsorship: !!c.sponsor, paymaster: !!c.paymaster,
    bundler: c.bundler, paymasterV09: !!c.paymasterV09, bundlerV09: !!c.paymasterV09 && !!c.bundlerV09Url, rateLimit: c.rateLimits.enabled, rpcFallback: !!c.rpc.fallback,
  };
}
