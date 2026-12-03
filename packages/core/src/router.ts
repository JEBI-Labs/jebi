import { encodeFunctionData, formatUnits, keccak256, parseAbi, stringToBytes, isAddress } from 'viem';
import type { TxPayload } from './types';
import { blockTarget, blockUserParams, hasRunnerTarget, liveOption, offeredTargetOptions, type BlockDef } from './blocks';
import { blockSelector } from './onchain';
import { CHAIN_ID } from './chain';

/**
 * JebiRouter — the one commission router for JEBI cards (contracts/contracts/JebiRouter.sol):
 * `route` (ETH or zero-value calls), `pay` (plain ETH sends), `routeToken` / `routeTokenPermit2`
 * (calls that spend an ERC-20). Every entry point takes `maxFeeBps`; the fee is charged on what the
 * target actually spent.
 *
 * Events (non-indexed fields after the three indexed ones; `cardId` is always the first data word):
 *  - CallRouted(sender, target, creator; cardId, selector, spent, fee, creatorCut)
 *      spent = ETH the target kept, fee = ETH fee on it.
 *  - Paid(sender, recipient, creator; cardId, forwarded, fee, creatorCut)
 *  - TokenCallRouted(sender, target, creator; cardId, selector, tokenIn, spent, fee, creatorCut, ethSpent, ethFee)
 *      spent = tokenIn the target took, fee = token fee on it (0 when nothing was spent).
 */
export const JEBI_ROUTER_ABI = parseAbi([
  'function quote(uint256 amount) view returns (uint256 fee, uint256 total)',
  'function quoteToken(uint256 amount) view returns (uint256 fee, uint256 total)',
  'function route(address target, bytes data, address creator, bytes32 cardId, uint16 maxFeeBps) payable returns (bytes)',
  'function pay(address recipient, address creator, bytes32 cardId, uint16 maxFeeBps) payable',
  'function routeToken(address target, bytes data, address tokenIn, uint256 amountIn, address[] sweep, address creator, bytes32 cardId, uint16 maxFeeBps) payable returns (bytes)',
  'function routeTokenPermit2(address target, bytes data, uint256 amountIn, ((address token, uint256 amount) permitted, uint256 nonce, uint256 deadline) permit, bytes signature, address[] sweep, address creator, bytes32 cardId, uint16 maxFeeBps) payable returns (bytes)',
  'function feeBps() view returns (uint16)',
  'function creatorShareBps() view returns (uint16)',
  'function treasury() view returns (address)',
  'function feeVault() view returns (address)',
  'function allowedCall(address target, bytes4 selector) view returns (bool)',
  'function watchToken(address target) view returns (address)',
  'function claimable(address account) view returns (uint256)',
  'function claimableToken(address token, address account) view returns (uint256)',
  'function withdraw()',
  'function withdrawToken(address token)',
  'function paused() view returns (bool)',
  'function setCalls(address[] targets, bytes4[] selectors, bool allowed)',
  'function setWatchToken(address target, address token)',
  'event CallRouted(address indexed sender, address indexed target, address indexed creator, bytes32 cardId, bytes4 selector, uint256 spent, uint256 fee, uint256 creatorCut)',
  'event Paid(address indexed sender, address indexed recipient, address indexed creator, bytes32 cardId, uint256 forwarded, uint256 fee, uint256 creatorCut)',
  'event TokenCallRouted(address indexed sender, address indexed target, address indexed creator, bytes32 cardId, bytes4 selector, address tokenIn, uint256 spent, uint256 fee, uint256 creatorCut, uint256 ethSpent, uint256 ethFee)',
]);

/**
 * @deprecated There is one router now; kept as an alias so callers written for the token router
 * (V2) keep compiling. Same ABI as JEBI_ROUTER_ABI.
 */
export const JEBI_ROUTER_V2_ABI = JEBI_ROUTER_ABI;

/** 100 bps = 1%. Mirrors the router's configured feeBps; override with JEBI_FEE_BPS. */
export const DEFAULT_FEE_BPS = 100;
/** The router's hard cap (MAX_FEE_BPS). */
export const MAX_FEE_BPS = 500;

export interface RouterConfig {
  address: `0x${string}`;
  /** The fee the server quotes; also sent as `maxFeeBps`, so a higher on-chain fee reverts. */
  feeBps: number;
}

/**
 * ETH: same math as JebiRouter.quote. The fee is charged on top and rounded down, so to make the
 * target receive `amount` the sender pays `total = amount + floor(amount * feeBps / 10000)`.
 * Worst case for `route`: a target that refunds part of it refunds the matching fee too.
 */
export function quoteRouterFee(amount: bigint, feeBps: number): { fee: bigint; total: bigint } {
  if (amount < 0n) throw new Error('amount must not be negative');
  const fee = (amount * BigInt(feeBps)) / 10_000n;
  return { fee, total: amount + fee };
}

/**
 * Tokens: same math as JebiRouter.quoteToken — the fee on top, rounded UP (any non-zero amount
 * pays at least one unit while feeBps > 0). `total` is the allowance the router needs; the fee is
 * then charged on what the target actually spends and the rest comes back.
 */
export function quoteTokenFee(amount: bigint, feeBps: number): { fee: bigint; total: bigint } {
  if (amount < 0n) throw new Error('amount must not be negative');
  const bps = BigInt(feeBps);
  const fee = amount === 0n || bps === 0n ? 0n : (amount * bps + 9_999n) / 10_000n;
  return { fee, total: amount + fee };
}

/**
 * Fee-inclusive amounts: the runner types the TOTAL they spend and the commission comes out of it.
 * Returns the largest amount `a` the target may receive (ETH) or spend (tokens) such that
 * `a + fee(a) <= total`, with exactly the router's rounding (`quote`: fee rounded down for ETH;
 * `quoteToken`: fee rounded up for tokens). Starts from floor(total * 10000 / (10000 + feeBps))
 * and only ever steps by single units, so the result never makes the spend exceed `total`.
 * 0 when `total` cannot carry any amount (e.g. 1 unit of a token at a non-zero fee).
 */
export function amountBeforeFee(total: bigint, feeBps: number, mode: 'eth' | 'token'): bigint {
  if (total < 0n) throw new Error('amount must not be negative');
  if (total === 0n || feeBps <= 0) return total;
  const quoteOf = mode === 'eth' ? quoteRouterFee : quoteTokenFee;
  let a = (total * 10_000n) / (10_000n + BigInt(feeBps));
  while (a > 0n && quoteOf(a, feeBps).total > total) a -= 1n;
  while (quoteOf(a + 1n, feeBps).total <= total) a += 1n;
  return a;
}

/** The split of a fee-inclusive total: what the target gets, the fee, and what is actually sent. */
export function splitInclusive(total: bigint, feeBps: number, mode: 'eth' | 'token'): { amount: bigint; fee: bigint; total: bigint } {
  const amount = amountBeforeFee(total, feeBps, mode);
  const q = (mode === 'eth' ? quoteRouterFee : quoteTokenFee)(amount, feeBps);
  return { amount, fee: q.fee, total: q.total };
}

/** The bytes32 card id echoed in router events: keccak256 of the shortId string. */
export function cardIdOf(shortId: string): `0x${string}` {
  return keccak256(stringToBytes(shortId));
}

/** Parses JEBI_ROUTER / JEBI_FEE_BPS-style strings into a RouterConfig, or undefined when unset. */
export function parseRouterConfig(
  address: string | undefined, feeBps: string | undefined, name = 'JEBI_ROUTER',
): RouterConfig | undefined {
  const addr = address?.trim();
  if (!addr) return undefined;
  if (!isAddress(addr)) throw new Error(`invalid ${name} address: ${addr}`);
  const bps = feeBps === undefined || feeBps.trim() === '' ? DEFAULT_FEE_BPS : Number(feeBps);
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_FEE_BPS) throw new Error(`invalid JEBI_FEE_BPS: ${feeBps}`);
  return { address: addr, feeBps: bps };
}

/** Whether a block's call goes through the router's `route` / `pay` under this config. */
export function isRouted(block: BlockDef, router: RouterConfig | undefined): router is RouterConfig {
  return !!router && block.routable && block.chainId === CHAIN_ID && !block.builtin;
}

/**
 * Wraps a direct call into a router call. A plain ETH send (`data === '0x'`) becomes
 * `pay(recipient, creator, cardId, maxFeeBps)`; anything else becomes
 * `route(target, data, creator, cardId, maxFeeBps)`. msg.value becomes `value + fee`.
 */
export function routeTx(
  tx: TxPayload, opts: { router: RouterConfig; creator: `0x${string}`; cardId: `0x${string}` },
): { transaction: TxPayload; fee: bigint; total: bigint; amount: bigint } {
  const amount = BigInt(tx.value);
  const { fee, total } = quoteRouterFee(amount, opts.router.feeBps);
  const max = opts.router.feeBps;
  const data = tx.data === '0x'
    ? encodeFunctionData({ abi: JEBI_ROUTER_ABI, functionName: 'pay', args: [tx.to, opts.creator, opts.cardId, max] })
    : encodeFunctionData({ abi: JEBI_ROUTER_ABI, functionName: 'route', args: [tx.to, tx.data, opts.creator, opts.cardId, max] });
  return {
    transaction: { to: opts.router.address, data, value: total.toString(), chainId: tx.chainId },
    fee, total, amount,
  };
}

// ---------------------------------------------------------------------------
// Token routing (routeToken)
// ---------------------------------------------------------------------------

/**
 * Whether a block's call goes through the router's `routeToken` under this config. A block with
 * `tokenRoute.onlyTargets` is routed only when the stage's target (from the creator params) is
 * listed; without creator params such a block counts as not routed.
 */
export function isTokenRouted(
  block: BlockDef, router: RouterConfig | undefined, creatorParams?: Record<string, unknown>,
  userParams?: Record<string, unknown>,
): router is RouterConfig {
  if (!router || !block.tokenRoute || block.chainId !== CHAIN_ID || block.builtin) return false;
  const only = block.tokenRoute.onlyTargets;
  if (!only) return true;
  // A live catalog (ParamSpec.optionsFrom) may add targets the router was opened for since.
  const from = typeof block.target === 'object' ? block.target.optionsFrom : undefined;
  const listed = (t: string) => only.some((x) => x.toLowerCase() === t.toLowerCase()) || (!!from && !!liveOption(from, t)?.routed);
  // A runner-picked target: routed when every option is listed (before the pick: the card's
  // promise), or when the picked one is (at build time).
  if (hasRunnerTarget(block)) {
    const t = block.target as { param: string };
    if (userParams?.[t.param] === undefined || userParams[t.param] === '') return offeredTargetOptions(block).every(listed);
  } else if (!creatorParams) return false;
  try {
    return listed(blockTarget(block, creatorParams ?? {}, userParams));
  } catch {
    return false;
  }
}

/**
 * A runner-picked token-routed block whose offered targets are routed for some picks and not for
 * others (a live catalog with curves the router does not allow yet): before the pick the card can
 * only say the commission applies to some picks. False when every pick is routed, or none is.
 */
export function isTokenRoutedOnSomePicks(block: BlockDef, router: RouterConfig | undefined): boolean {
  if (!hasRunnerTarget(block) || isTokenRouted(block, router)) return false;
  const param = (block.target as { param: string }).param;
  return offeredTargetOptions(block).some((t) => isTokenRouted(block, router, {}, { [param]: t }));
}

/**
 * Whether a block's routing can differ from one run to the next: a token-routed block whose
 * target the runner picks (each pick is routed or not on its own). Points then accept either
 * evidence for its stage. A creator-picked target is fixed per card and keeps one way.
 */
export function tokenRouteMayVary(block: BlockDef, router: RouterConfig | undefined): boolean {
  return !!router && !!block.tokenRoute && block.chainId === CHAIN_ID && !block.builtin && hasRunnerTarget(block);
}

const APPROVE_ABI = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);

/**
 * Wraps a direct token-spending call into `routeToken(target, data, tokenIn, amount, sweep,
 * creator, cardId, maxFeeBps)` and returns the one approval the user now needs:
 * `tokenIn.approve(router, amount + fee)` (fee rounded up, as on chain). `fee` is the most the
 * user pays; the router charges it on what the target spends and refunds the rest. Any ETH value
 * keeps the ETH rule (`value + fee`, the fee in ETH).
 */
export function routeTokenTx(
  tx: TxPayload,
  opts: {
    router: RouterConfig;
    creator: `0x${string}`;
    cardId: `0x${string}`;
    tokenIn: `0x${string}`;
    amount: bigint;
    sweep: `0x${string}`[];
  },
): { transaction: TxPayload; approval: TxPayload; fee: bigint; total: bigint; amount: bigint; ethFee: bigint; ethTotal: bigint } {
  const { fee, total } = quoteTokenFee(opts.amount, opts.router.feeBps);
  const eth = quoteRouterFee(BigInt(tx.value), opts.router.feeBps);
  const data = encodeFunctionData({
    abi: JEBI_ROUTER_ABI,
    functionName: 'routeToken',
    args: [tx.to, tx.data, opts.tokenIn, opts.amount, opts.sweep, opts.creator, opts.cardId, opts.router.feeBps],
  });
  return {
    transaction: { to: opts.router.address, data, value: eth.total.toString(), chainId: tx.chainId },
    approval: {
      to: opts.tokenIn,
      data: encodeFunctionData({ abi: APPROVE_ABI, functionName: 'approve', args: [opts.router.address, total] }),
      value: '0',
      chainId: tx.chainId,
    },
    fee, total, amount: opts.amount, ethFee: eth.fee, ethTotal: eth.total,
  };
}

// ---------------------------------------------------------------------------
// The router's owner configuration, derived from the seed
// ---------------------------------------------------------------------------

/** One (target, selector) the router must allow, plus the target's watched payment token. */
export interface RouterCall {
  target: `0x${string}`;
  selector: `0x${string}`;
  /** `watchToken(target)`: set for targets that pull their payment token without an allowance. */
  watchToken?: `0x${string}`;
  /** Seed block(s) that need it. */
  blocks: string[];
}

/**
 * Every (target, selector) the seed routes through the router: `routable` blocks with a fixed
 * target (route), and token-routed blocks on their fixed target or each `onlyTargets` entry
 * (routeToken). Plain ETH sends go through `pay`, which needs no allowlist.
 */
export function routerCallsFor(blocks: readonly BlockDef[]): RouterCall[] {
  const byKey = new Map<string, RouterCall>();
  const add = (target: `0x${string}`, selector: `0x${string}`, block: BlockDef, watch?: `0x${string}`) => {
    const key = `${target.toLowerCase()}:${selector}`;
    const prev = byKey.get(key);
    if (prev) { prev.blocks.push(block.id); return; }
    byKey.set(key, { target, selector, ...(watch ? { watchToken: watch } : {}), blocks: [block.id] });
  };
  for (const b of blocks) {
    if (b.chainId !== CHAIN_ID || b.builtin || !b.abi) continue;
    const selector = blockSelector(b);
    const watch = b.tokenRoute?.pullsWithoutAllowance ? b.tokenRoute.tokenIn : undefined;
    const targets: `0x${string}`[] = typeof b.target === 'string' ? [b.target] : [...(b.tokenRoute?.onlyTargets ?? [])];
    if (b.routable && typeof b.target === 'string') add(b.target, selector, b);
    if (b.tokenRoute) for (const t of targets) add(t, selector, b, watch);
  }
  return [...byKey.values()];
}

/** One owner transaction `configure` sends to the router, in order. */
export type RouterConfigStep =
  | { kind: 'setWatchToken'; target: `0x${string}`; token: `0x${string}`; blocks: string[] }
  | { kind: 'setCalls'; calls: RouterCall[] };

/**
 * The router transactions that bring it to what the seed needs, given what it has now
 * (`allowed(call)`, `watched(target)`). Every missing watched token is set FIRST, then the missing
 * (target, selector) pairs are allowed in one `setCalls`: a target that pulls its payment token
 * without an allowance is never callable through the router while its watched token is unset.
 */
export function routerConfigPlan(
  calls: readonly RouterCall[],
  state: { allowed: (c: RouterCall) => boolean; watched: (target: `0x${string}`) => string },
): RouterConfigStep[] {
  const steps: RouterConfigStep[] = [];
  const seen = new Set<string>();
  for (const c of calls) {
    if (!c.watchToken || seen.has(c.target.toLowerCase())) continue;
    seen.add(c.target.toLowerCase());
    if (state.watched(c.target).toLowerCase() !== c.watchToken.toLowerCase()) {
      steps.push({ kind: 'setWatchToken', target: c.target, token: c.watchToken, blocks: [...c.blocks] });
    }
  }
  const missing = calls.filter((c) => !state.allowed(c));
  if (missing.length) steps.push({ kind: 'setCalls', calls: missing });
  return steps;
}

// ---------------------------------------------------------------------------
// Fee-inclusive typed amounts
// ---------------------------------------------------------------------------

/** A runner-typed amount param whose commission is taken out of it (see amountBeforeFee). */
export interface InclusiveParam {
  param: string;
  /** 'eth': msg.value (quote, fee rounded down); 'token': routeToken amountIn (quoteToken, rounded up). */
  mode: 'eth' | 'token';
  /** Decimals of the param's unit (18 for ether, n for {decimals:n}, 0 for raw). */
  decimals: number;
}

/**
 * Which of a routed block's amounts are typed by the runner and therefore fee-inclusive.
 * Only `user` params qualify: a fixed price (`value.source: 'fixed'`, `tokenRoute.amount`) or a
 * creator-set one stays exact for the target, so its commission is charged on top. Empty when the
 * block is not routed under this config. `userParams` carries a runner-picked target, so the mode
 * follows the pick (as for the creator-picked block on that target), not the other options.
 */
export function feeInclusiveParams(
  block: BlockDef, router: RouterConfig | undefined, tokenRouter: RouterConfig | undefined,
  creatorParams?: Record<string, unknown>, userParams?: Record<string, unknown>,
): InclusiveParam[] {
  const user = new Map(blockUserParams(block).map((f) => [f.name, f]));
  const decimalsOf = (name: string) => {
    const f = user.get(name)!;
    return f.decimals ?? (f.unit === 'raw' ? 0 : 18);
  };
  const out: InclusiveParam[] = [];
  const ethParam = block.value && block.value.source === 'user' && user.has(block.value.param) ? block.value.param : undefined;
  if (isTokenRouted(block, tokenRouter, creatorParams, userParams)) {
    const p = block.tokenRoute!.amountParam;
    if (p && user.has(p)) out.push({ param: p, mode: 'token', decimals: decimalsOf(p) });
    // The same param in both legs keeps the stricter (token) rounding only.
    if (ethParam && ethParam !== p) out.push({ param: ethParam, mode: 'eth', decimals: 18 });
  } else if (isRouted(block, router) && ethParam) {
    out.push({ param: ethParam, mode: 'eth', decimals: 18 });
  }
  return out;
}

/** "0.001" → raw units, strictly (no rounding); null for anything the block builder would reject. */
function parseExact(raw: unknown, decimals: number): bigint | null {
  const s = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' || typeof raw === 'bigint' ? String(raw) : '';
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const frac = m[2] ?? '';
  if (frac.length > decimals) return null;
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
}

export class FeeInclusiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeeInclusiveError';
  }
}

/**
 * Rewrites the typed values of fee-inclusive params to the amount the target receives, so the
 * block builds with it and the router's pull (`amount + fee`) is at most what was typed. Values
 * that do not parse are left alone (the builder reports them). Throws FeeInclusiveError when a
 * typed amount is too small to carry the commission.
 */
export function applyFeeInclusive(
  userParams: Record<string, unknown>, params: InclusiveParam[], feeBps: number,
): { userParams: Record<string, unknown>; splits: Array<InclusiveParam & { typed: bigint; amount: bigint; fee: bigint; total: bigint }> } {
  const next: Record<string, unknown> = { ...userParams };
  const splits: Array<InclusiveParam & { typed: bigint; amount: bigint; fee: bigint; total: bigint }> = [];
  for (const p of params) {
    const typed = parseExact(userParams[p.param], p.decimals);
    if (typed === null || typed === 0n) continue;
    const s = splitInclusive(typed, feeBps, p.mode);
    if (s.amount === 0n) throw new FeeInclusiveError(`The amount is too small to cover the ${feeBps / 100}% JEBI commission.`);
    next[p.param] = p.decimals === 0 ? s.amount.toString() : formatUnits(s.amount, p.decimals);
    splits.push({ ...p, typed, ...s });
  }
  return { userParams: next, splits };
}
