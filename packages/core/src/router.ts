import { encodeFunctionData, keccak256, parseAbi, stringToBytes, isAddress } from 'viem';
import type { TxPayload } from './types';
import { blockTarget, type BlockDef } from './blocks';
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
): router is RouterConfig {
  if (!router || !block.tokenRoute || block.chainId !== CHAIN_ID || block.builtin) return false;
  const only = block.tokenRoute.onlyTargets;
  if (!only) return true;
  if (!creatorParams) return false;
  try {
    const target = blockTarget(block, creatorParams).toLowerCase();
    return only.some((t) => t.toLowerCase() === target);
  } catch {
    return false;
  }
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
