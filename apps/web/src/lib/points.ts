/**
 * MOI points — pure verification logic for POST /api/points/claim. No Prisma, no env: the RPC
 * client and router config are injected so this is unit-testable with mocks. The ledger writes,
 * the one-claim-per-transaction rule and the daily limits are in lib/points-ledger.ts.
 *
 * A claim is bound to the card (web audit M-2, M-3, V2-04):
 *  - every claimed transaction succeeded in a SEALED block (a Flashblocks preconfirmed receipt is
 *    "not available yet": lib/sealed-receipt.ts) mined AFTER the card was created;
 *  - a ROUTED stage is evidenced only by the JebiRouter's own event (emitter = router) that names
 *    this card's `cardId`, the stage's target, the stage's selector (CallRouted / TokenCallRouted,
 *    with the block's tokenIn) or a `Paid` to the stage's recipient, sent by the executor, and —
 *    where the stage moves value — `spent` (or `forwarded`) > 0. Nothing is weighted by an amount;
 *  - a DIRECT stage is credited only for a transaction sent by the executor whose `to` and calldata
 *    are what the card builds for that executor: selector, every fixed / creator / account argument
 *    re-derived and compared; user-typed amounts must be > 0 where they move value; ETH sends
 *    must carry value > 0;
 *  - a BATCH (EIP-7702 self-call) credits a stage only for the router's card-bound event, or for a
 *    log whose emitter, topic0 and indexed arguments are exactly what that block must emit for the
 *    executor (mint Transfer, WETH Deposit, EAS Attested, NameClaimed, PUSD FaucetClaimed, PabalRace
 *    Entered with the card's coat, PabalRace Spur). Anything else is not credited.
 *  - a PROGRAM block (one with an `encoded` arg, e.g. the Giwater Universal Router `execute`) runs
 *    through a generic entry point, so (target, selector) proves nothing about what ran. Its
 *    calldata is decoded and compared with the card's program in full (commands, actions, pool,
 *    recipient = executor; only the deadline is free and the quoted minimum must be > 0) for a
 *    direct run AND for a routed one (the `data` inside JebiRouter.route). In a batch, where the
 *    calldata is the wallet's own, the receipt must show the program's effect for the executor:
 *    the card's pool swapped ETH for the token (the CLPoolManager's Swap for that poolId, sent by
 *    the Universal Router, ETH paid in) and at most that swap's output transferred from the
 *    Infinity Vault to the executor.
 *  - a PABAL AGENT BUY (`pabal.agent.buy-*`) goes to CurveMarketV5.buy, shared by every agent:
 *    (target, selector) cannot tell agents apart, so the calldata is compared too (agent id fixed,
 *    amount and quoted minimum > 0), routed (the `data` inside JebiRouter.routeToken, with PUSD in
 *    and exactly the block's sweep) as well as direct. In a batch the receipt must show the buy:
 *    the market's Trade(agentId, trader, isBuy = true, tokens > 0) by the executor (direct) or the
 *    router (routed), and at most that many agent tokens transferred to the executor.
 *  - an SAE LAUNCHPAD BUY (`sae.launchpad.buy`) goes to the shared launchpad's buy(token, …) with
 *    the token a creator param, and TokenCallRouted names no token: routed, the `data` inside
 *    routeToken must be buy(the card's token, amount > 0, minimum > 0) with tETH in and exactly the
 *    card's token swept; in a batch the launchpad's Trade(token, router, isBuy) and at most that
 *    many of the card's token swept to the executor (as for Pabal).
 *  - a relayed (sponsored) transaction is credited to the account that signed it, recorded server-side.
 */
import {
  decodeAbiParameters, decodeEventLog, decodeFunctionData, encodeAbiParameters, isAddress, keccak256, parseAbi, parseAbiParameters, slice, stringToBytes,
  zeroAddress,
  type AbiFunction, type AbiParameter, type Hex,
} from 'viem';
import {
  ADDRESSES, ENTRY_POINT_V08, ENTRY_POINT_V09, JEBI_NAMES_ADDRESS, JEBI_ROUTER_ABI, MOI_POINTS, POINT_REASONS, blockRegistry, blockSelector, blockUserParams,
  buildBlockTx, buildMintTx, cardIdOf, encodedParams, hasEncodedArgs, GIWATER_ETH_POOLS, PARTNER_ADDRESSES, pabalAgentOf, resolveTokenRoute,
  type ArgSpec, type BlockDef, type BlockRegistry, type PointReason, type RouterConfig,
  quotedArgs,
} from '@jebi/core';
import { stageTargets, isStageTarget, CallError, type BlinkRow, type StageTarget } from './call-logic';
import { lookupReceipt, type ReceiptLookup } from './sealed-receipt';

export class PointsError extends Error {
  constructor(msg: string, public status = 400) { super(msg); }
}

export interface Credit { account: string; reason: PointReason; points: number }

type Log = { address: string; topics?: readonly string[]; data?: string };

/** The subset of a viem PublicClient the claim needs. */
export interface ReceiptClient {
  getTransactionReceipt(args: { hash: `0x${string}` }): Promise<{
    status: 'success' | 'reverted'; from: string; to: string | null;
    blockHash?: `0x${string}` | null;
    logs?: ReadonlyArray<Log>;
  }>;
  getTransaction(args: { hash: `0x${string}` }): Promise<{ input: `0x${string}`; to: string | null; from?: string; value?: bigint }>;
  getBlock(args: { blockHash: `0x${string}` }): Promise<{ timestamp: bigint }>;
}

export interface VerifiedExecution {
  txHash: string;
  executor: string;
  stage: number;
  chainId: number;
  routed: boolean;
  /** The step moved no value (nothing spent, no ETH sent): capped separately in the ledger. */
  free: boolean;
  minedAt?: Date;
  credits: Credit[];
}

const TX_RE = /^0x[0-9a-fA-F]{64}$/;
export const ACCOUNT_RE = /^0x[0-9a-fA-F]{40}$/;

/** Card-creation bonus (+20 to the creator), credited once per card on its first verified run by someone else. */
export function cardCreateCredit(creator: string): Credit {
  return { account: creator.toLowerCase(), reason: POINT_REASONS.cardCreate, points: MOI_POINTS.cardCreate };
}

/** Executor +10 and creator +5 (the latter only when they differ). */
export function executionCredits(executor: string, creator: string): Credit[] {
  const ex = executor.toLowerCase();
  const cr = creator.toLowerCase();
  const credits: Credit[] = [{ account: ex, reason: POINT_REASONS.execute, points: MOI_POINTS.execute }];
  if (cr !== ex) credits.push({ account: cr, reason: POINT_REASONS.creatorExecute, points: MOI_POINTS.creatorExecute });
  return credits;
}

// ---------------------------------------------------------------------------
// Stage model
// ---------------------------------------------------------------------------

/** What a stage is, for matching: the block (chain cards) or the legacy kind and its params. */
interface StageModel {
  t: StageTarget;
  block?: BlockDef;
  creatorParams: Record<string, unknown>;
  legacy?: { kind: string; params: Record<string, unknown> };
}

function stageModels(blink: BlinkRow, opts: { router?: RouterConfig; routerV2?: RouterConfig; registry?: BlockRegistry }): StageModel[] {
  let targets: StageTarget[];
  try {
    targets = stageTargets(blink, opts);
  } catch (e) {
    throw new PointsError((e as Error).message, e instanceof CallError ? e.status : 500);
  }
  let parsed: { stages?: { blockId?: string; kind?: string; params?: Record<string, unknown> }[] } & Record<string, unknown>;
  try { parsed = JSON.parse(blink.params); } catch { throw new PointsError('invalid card definition', 500); }
  const registry = opts.registry ?? blockRegistry;
  return targets.map((t, i) => {
    if (blink.template === 'chain') {
      const s = parsed.stages![i];
      return { t, block: registry.get(s.blockId!), creatorParams: s.params ?? {} };
    }
    if (blink.template === 'flow') {
      const s = parsed.stages![i];
      return { t, creatorParams: {}, legacy: { kind: s.kind!, params: s.params ?? {} } };
    }
    return { t, creatorParams: {}, legacy: { kind: blink.template, params: parsed ?? {} } };
  });
}

/** Whether the stage moves value from the user (ETH or tokens). */
export function stageMovesValue(m: { block?: BlockDef; legacy?: { kind: string } }): boolean {
  if (m.block) return !!m.block.value || !!m.block.tokenRoute || !!m.block.approvals?.length || m.block.abi === '';
  return m.legacy?.kind === 'transfer';
}

// ---------------------------------------------------------------------------
// Router events (routed stages, single or batched)
// ---------------------------------------------------------------------------

const pad = (a: string) => `0x${a.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;

/** Index of the router log that evidences this routed stage for `executor`, or a reason. */
function matchRouterEvent(m: StageModel, logs: Log[], used: Set<number>, cardId: string, router: string, executor: string): number | string {
  const b = m.block;
  if (!b) return 'legacy stages are never routed';
  const valueMoving = stageMovesValue(m);
  for (const [i, l] of logs.entries()) {
    if (used.has(i) || l.address.toLowerCase() !== router) continue;
    let ev: { eventName: string; args: Record<string, unknown> };
    try {
      ev = decodeEventLog({ abi: JEBI_ROUTER_ABI, topics: l.topics as [Hex, ...Hex[]], data: (l.data ?? '0x') as Hex }) as unknown as typeof ev;
    } catch { continue; }
    const a = ev.args;
    if (String(a.cardId).toLowerCase() !== cardId || String(a.sender).toLowerCase() !== executor) continue;
    if (b.abi === '') {
      if (ev.eventName === 'Paid' && String(a.recipient).toLowerCase() === m.t.target && (a.forwarded as bigint) > 0n) return i;
      continue;
    }
    if (!isStageTarget(m.t, String(a.target).toLowerCase())) continue;
    if (String(a.selector).toLowerCase() !== blockSelector(b)) continue;
    if (b.tokenRoute && m.t.router) {
      if (ev.eventName !== 'TokenCallRouted' || String(a.tokenIn).toLowerCase() !== b.tokenRoute.tokenIn.toLowerCase()) continue;
      if ((a.spent as bigint) <= 0n) continue;
      return i;
    }
    if (ev.eventName !== 'CallRouted') continue;
    if (valueMoving && (a.spent as bigint) <= 0n) continue;
    return i;
  }
  return 'no JebiRouter event for this card, target and selector from this account in the transaction';
}

// ---------------------------------------------------------------------------
// Direct calls: re-derive and compare
// ---------------------------------------------------------------------------

const T_TRANSFER = keccak256(stringToBytes('Transfer(address,address,uint256)'));
const T_DEPOSIT = keccak256(stringToBytes('Deposit(address,uint256)'));
const T_ATTESTED = keccak256(stringToBytes('Attested(address,address,bytes32,bytes32)'));
const T_NAME = keccak256(stringToBytes('NameClaimed(address,string)'));
const T_FAUCET_CLAIMED = keccak256(stringToBytes('FaucetClaimed(address,uint256)'));
const T_ENTERED = keccak256(stringToBytes('Entered(address,string,uint8)'));
const T_SPUR = keccak256(stringToBytes('Spur(address,uint64,uint64)'));
const T_PABAL_TRADE = keccak256(stringToBytes('Trade(uint256,address,bool,uint256,uint256,uint256,uint256)'));

/** The exact log a block must emit for `account` when run directly (batch evidence), or null. */
function expectedLog(m: StageModel, account: string, stampSchemaUid?: string): { address: string; topics: (string | null | ((topic: string) => boolean))[]; positive?: boolean; data?: (data: Hex) => boolean } | null {
  const id = m.block?.id ?? (m.legacy ? `legacy.${m.legacy.kind}` : '');
  // A runner-picked token-routed block (the Ammora swap picker), run direct: the picked target
  // pulls tokenIn from the runner, so the runner's Transfer of a positive amount to one of the
  // stage's accepted targets is the evidence.
  if (m.t.eitherWay && m.block?.tokenRoute) {
    const toTarget = (topic: string) => topic.length === 66 && isStageTarget(m.t, `0x${topic.slice(26)}`);
    return { address: m.block.tokenRoute.tokenIn.toLowerCase(), topics: [T_TRANSFER, pad(account), toTarget], positive: true };
  }
  switch (id) {
    case 'jebi.nft.mint':
    case 'legacy.mint':
      return { address: m.t.target, topics: [T_TRANSFER, pad(zeroAddress), pad(account), null] };
    case 'giwa.weth.wrap':
      return { address: m.t.target, topics: [T_DEPOSIT, pad(account)], positive: true };
    case 'jebi.eas.stamp':
    case 'legacy.stamp':
      if (!stampSchemaUid) return null;
      return { address: ADDRESSES.eas.toLowerCase(), topics: [T_ATTESTED, pad(account), pad(account), stampSchemaUid.toLowerCase()] };
    case 'jebi.names.claim':
    case 'legacy.name':
      return { address: JEBI_NAMES_ADDRESS.toLowerCase(), topics: [T_NAME, pad(account)] };
    // Pabal: PUSD's FaucetClaimed(account, amount > 0); PabalRace's Entered(owner, name, coat) with
    // the card's coat; Spur(owner, round).
    case 'pabal.pusd.claim':
      return { address: PARTNER_ADDRESSES.pabalPusd.toLowerCase(), topics: [T_FAUCET_CLAIMED, pad(account)], positive: true };
    case 'pabalrace.horse.enter': {
      const coat = String(m.creatorParams.coat ?? '');
      return {
        address: PARTNER_ADDRESSES.pabalRace.toLowerCase(), topics: [T_ENTERED, pad(account)],
        data: (data) => {
          try { return /^\d+$/.test(coat) && decodeAbiParameters(parseAbiParameters('string, uint8'), data)[1] === Number(coat); } catch { return false; }
        },
      };
    }
    case 'pabalrace.horse.spur':
      return { address: PARTNER_ADDRESSES.pabalRace.toLowerCase(), topics: [T_SPUR, pad(account), null] };
    default:
      return null;
  }
}

function findLog(logs: Log[], used: Set<number>, want: NonNullable<ReturnType<typeof expectedLog>>): number {
  return logs.findIndex((l, i) => {
    if (used.has(i) || l.address.toLowerCase() !== want.address) return false;
    const t = (l.topics ?? []).map((x) => x.toLowerCase());
    if (t.length !== want.topics.length) return false;
    if (!want.topics.every((w, k) => w === null || (typeof w === 'function' ? w(t[k]) : t[k] === w))) return false;
    if (want.data && !want.data((l.data ?? '0x') as Hex)) return false;
    if (want.positive) {
      try { return BigInt(slice((l.data ?? '0x') as Hex, 0, 32)) > 0n; } catch { return false; }
    }
    return true;
  });
}

const T_SWAP_CL = keccak256(stringToBytes('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24,uint16)'));

type LogWant = NonNullable<ReturnType<typeof expectedLog>>;

/**
 * The logs a program block's run must leave for `account` (batch evidence, see the module
 * comment), or null when the block is not one: the card's pool swapped for the Universal Router,
 * and the card's token sent from the Infinity Vault to the executor (TAKE).
 */
function programLogs(m: StageModel, account: string): { swap: LogWant; take: LogWant } | null {
  if (m.block?.id !== 'giwater.swap.eth-buy') return null;
  const token = String(m.creatorParams.token ?? '').toLowerCase();
  const pool = GIWATER_ETH_POOLS.find((p) => p.token.toLowerCase() === token);
  if (!pool) return null;
  return {
    swap: { address: PARTNER_ADDRESSES.giwaterClPoolManager.toLowerCase(), topics: [T_SWAP_CL, pool.poolId, pad(PARTNER_ADDRESSES.giwaterUniversalRouter)] },
    take: { address: token, topics: [T_TRANSFER, pad(PARTNER_ADDRESSES.giwaterVault), pad(account)], positive: true },
  };
}

/** amount0 / amount1 of a CLPoolManager Swap log (the swapper's deltas: negative = paid in). */
function swapAmounts(l: Log): { amount0: bigint; amount1: bigint } | null {
  try {
    const [amount0, amount1] = decodeAbiParameters(
      parseAbiParameters('int128, int128, uint160, uint128, int24, uint24, uint16'), (l.data ?? '0x') as Hex,
    );
    return { amount0, amount1 };
  } catch {
    return null;
  }
}

/**
 * Finds a Swap on the card's pool that BOUGHT the token with ETH (amount0 < 0: ETH paid in,
 * amount1 > 0: token out) and a Vault → executor Transfer of the token no larger than what that
 * swap paid out, so the tokens the executor got come from this buy (not a sell on the card's pool
 * plus a buy elsewhere). Marks both logs used, or returns a reason.
 */
function matchProgramLogs(want: { swap: LogWant; take: LogWant }, logs: Log[], used: Set<number>): string | null {
  const reason = 'the swap this step must make for your account (an ETH buy on its pool, the tokens paid to you) is not in the transaction';
  const swaps: Array<{ i: number; out: bigint }> = [];
  for (let i = 0, skip = new Set(used); ; ) {
    i = findLog(logs, skip, want.swap);
    if (i < 0) break;
    skip.add(i);
    const a = swapAmounts(logs[i]);
    if (a && a.amount0 < 0n && a.amount1 > 0n) swaps.push({ i, out: a.amount1 });
  }
  for (let i = 0, skip = new Set(used); ; ) {
    i = findLog(logs, skip, want.take);
    if (i < 0) break;
    skip.add(i);
    let value: bigint;
    try { value = BigInt(slice((logs[i].data ?? '0x') as Hex, 0, 32)); } catch { continue; }
    const s = swaps.find((x) => x.out >= value);
    if (s) { used.add(s.i); used.add(i); return null; }
  }
  return reason;
}

/**
 * SAE launchpad's trade event, read from real buys and a simulated sell (the source is unverified):
 * Trade(address indexed token, address indexed trader, bool isBuy, bool, uint256 tETH, uint256
 * tokens, uint256, uint256). On a buy `tokens` is what the trader received.
 */
const T_SAE_TRADE = '0x99d46e351c0f7df6082a7ea291c5780a48b20cf5f1cad750964c8098a7ee580a';

/**
 * A curve buy whose market is shared by many tokens (one Pabal agent; the SAE launchpad token the
 * creator picked): the market, its Trade log keyed to this token, how to read "a buy of N tokens"
 * from its data, and the token paid out. Not such a block: undefined.
 */
function curveBuyOf(m: StageModel): { market: string; topic0: string; key: string; token: string; bought: (data: Hex) => bigint } | undefined {
  if (!m.block) return undefined;
  const agent = pabalAgentOf(m.block.id);
  if (agent) {
    // Trade(uint256 indexed agentId, address indexed trader, bool isBuy, uint256 tokenAmount, …)
    return {
      market: PARTNER_ADDRESSES.pabalCurveMarket.toLowerCase(), topic0: T_PABAL_TRADE, key: pad(BigInt(agent.agentId).toString(16)), token: agent.token.toLowerCase(),
      bought: (data) => {
        const [isBuy, tokens] = decodeAbiParameters(parseAbiParameters('bool, uint256, uint256, uint256, uint256'), data);
        return isBuy ? tokens : 0n;
      },
    };
  }
  if (m.block.id === 'sae.launchpad.buy') {
    const token = String(m.creatorParams.token ?? '');
    if (!isAddress(token)) return undefined;
    return {
      market: PARTNER_ADDRESSES.saeLaunchpad.toLowerCase(), topic0: T_SAE_TRADE, key: pad(token), token: token.toLowerCase(),
      bought: (data) => {
        const [isBuy, , , tokens] = decodeAbiParameters(parseAbiParameters('bool, bool, uint256, uint256, uint256, uint256'), data);
        return isBuy ? tokens : 0n;
      },
    };
  }
  return undefined;
}

/**
 * A shared-market curve buy's batch evidence (see curveBuyOf): the market's Trade for the card's
 * token, a buy, by `trader` (the executor direct, the router routed), and a transfer of that token
 * to the executor (from the market direct, from the router's sweep routed) no larger than what the
 * Trade bought. The router's TokenCallRouted names no token, so without this a routed buy of any
 * token on the same market would pass. Marks both logs used; null = evidenced, else the reason.
 * Not such a block: undefined.
 */
function matchCurveBuyLogs(m: StageModel, executor: string, trader: string, logs: Log[], used: Set<number>): string | null | undefined {
  const c = curveBuyOf(m);
  if (!c) return undefined;
  const reason = m.block!.id === 'sae.launchpad.buy'
    ? 'the buy this step must make for your account (the card’s token on the SAE launchpad, the tokens paid to you) is not in the transaction'
    : 'the buy this step must make for your account (this agent on Pabal, the tokens paid to you) is not in the transaction';
  // A Pabal Trade is emitted alike by buy, buyWithMessage and buyETH, so the log cannot name the
  // path. That is acceptable: each is a real buy of this agent by `trader`. Through the router only
  // `buy` is allowed; buyETH reverts on this market (PUSD has no deposit()); buyWithMessage is a
  // `buy` that also posts a message. buybackBuy is the buyback vault's own (trader = the vault).
  // The SAE launchpad's Trade likewise only says this token was bought by `trader`.
  const trade: LogWant = { address: c.market, topics: [c.topic0, c.key, pad(trader)] };
  const from = trader === executor ? c.market : trader;
  const take: LogWant = { address: c.token, topics: [T_TRANSFER, pad(from), pad(executor)], positive: true };
  const buys: Array<{ i: number; out: bigint }> = [];
  for (let i = 0, skip = new Set(used); ; ) {
    i = findLog(logs, skip, trade);
    if (i < 0) break;
    skip.add(i);
    try {
      const out = c.bought((logs[i].data ?? '0x') as Hex);
      if (out > 0n) buys.push({ i, out });
    } catch { /* not a Trade */ }
  }
  for (let i = 0, skip = new Set(used); ; ) {
    i = findLog(logs, skip, take);
    if (i < 0) break;
    skip.add(i);
    let value: bigint;
    try { value = BigInt(slice((logs[i].data ?? '0x') as Hex, 0, 32)); } catch { continue; }
    const b = buys.find((x) => x.out >= value);
    if (b) { used.add(b.i); used.add(i); return null; }
  }
  return reason;
}

/**
 * Whether (target, selector) alone cannot identify what a routed stage ran, so the forwarded
 * calldata is compared too: a program block (generic entry point), a Pabal agent buy (one market
 * function shared by every agent), or a token route that sweeps a creator-picked token (the SAE
 * launchpad's buy(token, …): the router event names neither the token nor the sweep).
 */
function routedCalldataChecked(b: BlockDef): boolean {
  return hasEncodedArgs(b) || !!pabalAgentOf(b.id) || !!b.tokenRoute?.sweep?.some((t) => typeof t !== 'string');
}

/** viem decodes named tuples as objects; make everything positional and lowercase for comparison. */
function norm(p: AbiParameter, v: unknown): unknown {
  const m = /^(.*)\[(\d*)\]$/.exec(p.type);
  if (m) return (v as unknown[]).map((x) => norm({ ...p, type: m[1] } as AbiParameter, x));
  if (p.type === 'tuple') {
    const comps = (p as { components: readonly AbiParameter[] }).components;
    return comps.map((c, i) => norm(c, Array.isArray(v) ? v[i] : (v as Record<string, unknown>)[c.name ?? String(i)]));
  }
  if (typeof v === 'string') return v.toLowerCase();
  if (typeof v === 'bigint') return v.toString();
  return v;
}

function compareArg(spec: ArgSpec, p: AbiParameter, got: unknown, exp: unknown, valueParams: Set<string>): string | null {
  const name = spec.name ?? p.name ?? 'argument';
  switch (spec.source) {
    case 'deadline':
    case 'krwRate': // signed per run; the contract checked it
      return null;
    case 'quoted':
      try { return BigInt(String(got)) > 0n ? null : `${name} must be positive`; } catch { return `${name} is not a number`; }
    case 'user': {
      if (valueParams.has(spec.param)) {
        try { if (BigInt(String(got)) <= 0n) return `${name} must be positive`; } catch { return `${name} is not a number`; }
      }
      return null;
    }
    case 'tuple': {
      const comps = (p as { components: readonly AbiParameter[] }).components;
      for (const [i, c] of spec.components.entries()) {
        const r = compareArg(c, comps[i], (got as unknown[])[i], (exp as unknown[])[i], valueParams);
        if (r) return r;
      }
      return null;
    }
    case 'array': {
      const inner = { ...p, type: p.type.replace(/\[\d*\]$/, '') } as AbiParameter;
      const g = got as unknown[]; const e = exp as unknown[];
      if (g.length !== e.length || g.length !== spec.items.length) return `${name} does not match`;
      for (const [i, it] of spec.items.entries()) {
        const r = compareArg(it, inner, g[i], e[i], valueParams);
        if (r) return r;
      }
      return null;
    }
    case 'encoded': {
      // A nested program: decode both sides and compare every part. The bytes sent must be the
      // canonical encoding of what they decode to (no trailing or out-of-place data).
      const inner = encodedParams(spec);
      let g: readonly unknown[], e: readonly unknown[];
      try {
        g = decodeAbiParameters(inner, got as Hex);
        e = decodeAbiParameters(inner, exp as Hex);
        if (encodeAbiParameters(inner, g).toLowerCase() !== String(got).toLowerCase()) return `${name} is not this step’s program`;
      } catch {
        return `${name} is not this step’s program`;
      }
      for (const [i, it] of spec.args.entries()) {
        const r = compareArg(it, inner[i], norm(inner[i], g[i]), norm(inner[i], e[i]), valueParams);
        if (r) return r;
      }
      return null;
    }
    default:
      return JSON.stringify(got) === JSON.stringify(exp) ? null : `${name} does not match the card`;
  }
}

/** Placeholder user values that pass validation, so the fixed parts can be built and compared. */
function placeholderUserParams(block: BlockDef, account: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of blockUserParams(block)) {
    if (f.options?.length) out[f.name] = f.options[0].value;
    else if (f.default !== undefined) out[f.name] = f.default;
    else if (f.kind === 'amount' || f.kind === 'integer') out[f.name] = '1';
    else if (f.kind === 'address') out[f.name] = account;
    else if (f.kind === 'bool') out[f.name] = 'false';
    else if (f.kind === 'hex') out[f.name] = '0x';
    else out[f.name] = 'a'.repeat(Math.max(3, f.minLength ?? 3));
  }
  return out;
}

/**
 * Whether the transaction `tx` (sent by `account`) is what this stage builds for `account`.
 * null = it matches; otherwise the reason.
 */
function matchDirect(m: StageModel, tx: { input: Hex; value: bigint }, account: string, creator: string, logs: Log[], stampSchemaUid?: string): string | null {
  const input = (tx.input ?? '0x').toLowerCase() as Hex;
  const value = tx.value ?? 0n;
  if (m.legacy) {
    const p = m.legacy.params as Record<string, string>;
    switch (m.legacy.kind) {
      case 'transfer':
        if (p.token) return 'legacy token-transfer cards are retired (web audit C-4)';
        return input === '0x' && value > 0n ? null : 'a transfer step must send ETH to the recipient';
      case 'mint':
        try { return input === buildMintTx({ nftContract: p.nftContract, account }).data.toLowerCase() && value === 0n ? null : 'the call is not this card’s mint'; } catch { return 'the card cannot be verified'; }
      case 'stamp':
      case 'name': {
        const want = expectedLog(m, account, stampSchemaUid);
        return want && findLog(logs, new Set(), want) >= 0 ? null : `no ${m.legacy.kind} event for this account`;
      }
      default:
        return 'unknown stage';
    }
  }
  const b = m.block;
  if (!b) return 'unknown block';
  // Value rule first.
  if (b.value?.source === 'fixed') { if (value !== BigInt(b.value.wei)) return 'the ETH sent does not match the card'; }
  else if (b.value) { if (value <= 0n) return 'this step must send ETH'; }
  else if (value !== 0n) return 'this step sends no ETH';
  if (b.abi === '') return input === '0x' ? null : 'a plain send carries no calldata';
  if (input.length < 10 || slice(input, 0, 4) !== blockSelector(b)) return 'the function called is not this step’s';
  if (b.builtin) {
    const want = expectedLog(m, account, stampSchemaUid);
    return want && findLog(logs, new Set(), want) >= 0 ? null : `no ${b.builtin} event for this account`;
  }
  const fn = parseAbi([b.abi])[0] as AbiFunction;
  let expected: Hex;
  try {
    // A quoted minimum is priced per run (on the amount typed, the picked curve, the ETH sent): a
    // placeholder here, and compareArg only asks for > 0.
    const quotes = Object.fromEntries(quotedArgs(b).map((q) => [q.arg, 1n]));
    expected = buildBlockTx(b, { creatorParams: m.creatorParams, userParams: placeholderUserParams(b, account), account, creator, now: 0n, quotes, krwRate: '0x' }).data;
  } catch {
    return 'this step cannot be verified';
  }
  let got: readonly unknown[], exp: readonly unknown[];
  try {
    got = decodeFunctionData({ abi: [fn], data: input }).args ?? [];
    exp = decodeFunctionData({ abi: [fn], data: expected }).args ?? [];
  } catch {
    return 'the calldata does not decode as this step';
  }
  const valueParams = new Set<string>([
    ...(b.approvals ?? []).map((a) => a.amountParam).filter((x): x is string => !!x),
    ...(b.tokenRoute?.amountParam ? [b.tokenRoute.amountParam] : []),
  ]);
  for (const [i, spec] of b.args.entries()) {
    const r = compareArg(spec, fn.inputs[i], norm(fn.inputs[i], got[i]), norm(fn.inputs[i], exp[i]), valueParams);
    if (r) return r;
  }
  return null;
}

/**
 * A routed program block: the `data` JebiRouter.route forwarded must be this card's program for
 * `account` (see matchDirect), and the router must be the stage's. null = it matches.
 */
function matchRoutedProgram(m: StageModel, tx: { input: Hex; value?: bigint }, account: string, creator: string, logs: Log[]): string | null {
  const b = m.block!;
  let target: string, data: Hex;
  try {
    const d = decodeFunctionData({ abi: JEBI_ROUTER_ABI, data: tx.input });
    if (b.tokenRoute) {
      // routeToken(target, data, tokenIn, amountIn, sweep, …): the block's tokenIn and exactly its sweep.
      if (d.functionName !== 'routeToken') return 'this step is routed through routeToken() only';
      const [t, inner, tokenIn, , sweep] = d.args as unknown as [string, Hex, string, bigint, readonly string[]];
      if (tokenIn.toLowerCase() !== b.tokenRoute.tokenIn.toLowerCase()) return 'the routed call spends another token';
      let want: string[];
      try {
        want = resolveTokenRoute(b, { creatorParams: m.creatorParams, userParams: placeholderUserParams(b, account), account, creator, now: 0n })!.sweep.map((x) => x.toLowerCase()).sort();
      } catch {
        return 'this step cannot be verified';
      }
      const got = sweep.map((x) => x.toLowerCase()).sort();
      if (JSON.stringify(got) !== JSON.stringify(want)) return 'the routed call sweeps other tokens than this step’s';
      if (!isStageTarget(m.t, t.toLowerCase())) return 'the routed call goes to another contract';
      // The ETH sent with a token route is the block's value plus its fee: only a payable block has one.
      return matchDirect(m, { input: inner, value: b.value ? (tx.value ?? 0n) : 0n }, account, creator, logs);
    }
    if (d.functionName !== 'route') return 'this step is routed through route() only';
    [target, data] = [String(d.args[0]).toLowerCase(), d.args[1] as Hex];
  } catch {
    return 'the routed call does not decode';
  }
  if (!isStageTarget(m.t, target)) return 'the routed call goes to another contract';
  return matchDirect(m, { input: data, value: tx.value ?? 0n }, account, creator, logs);
}

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------

type Receipt = Awaited<ReturnType<ReceiptClient['getTransactionReceipt']>>;
type Block = Awaited<ReturnType<ReceiptClient['getBlock']>>;

/**
 * The sealed receipt and its block. A preconfirmed receipt is "not yet" whatever its status says,
 * so the clients retry (409); a failed RPC request is a 502.
 */
async function fetchReceipt(client: ReceiptClient, hash: `0x${string}`): Promise<{ receipt: Receipt; block: Block }> {
  let r: ReceiptLookup<Receipt, Block>;
  try {
    r = await lookupReceipt(client, hash);
  } catch {
    throw new PointsError('rpc error reading the receipt', 502);
  }
  if (r.state !== 'sealed') throw new PointsError('transaction receipt not available yet — retry shortly', 409);
  return r;
}

const ENTRY_POINTS = new Set([ENTRY_POINT_V08, ENTRY_POINT_V09].map((a) => a.toLowerCase()));

/**
 * A run through an ERC-4337 EntryPoint (a passkey account's, for one) earns nothing. Its sender is a
 * bundler, not the runner, and passkey accounts are free to make in any number (docs/web.md).
 */
function assertNotUserOperation(receipt: Receipt) {
  if (ENTRY_POINTS.has((receipt.to ?? '').toLowerCase())) throw new PointsError('runs from a passkey or other smart account sent by a bundler do not earn points');
}

/** The transaction must be mined after the card existed (no claiming old transactions). */
function assertAfterCreation(block: Block, createdAt: Date | undefined) {
  if (!createdAt) return;
  const minedAt = new Date(Number(block.timestamp) * 1000);
  if (minedAt < createdAt) throw new PointsError('this transaction was mined before the card was created');
  return minedAt;
}

export interface VerifyArgs {
  blink: BlinkRow & { createdAt?: Date };
  txHash: string;
  stage?: number;
  clientFor: (chainId: number) => ReceiptClient | undefined;
  router?: RouterConfig;
  /** @deprecated Same contract as `router` (one JebiRouter); when given, token stages match it. */
  routerV2?: RouterConfig;
  registry?: BlockRegistry;
  /** Card creation time: transactions mined earlier are refused (pass blink.createdAt). */
  createdAt?: Date;
  /** STAMP_SCHEMA_UID: the schema a stamp stage's Attested event must carry. */
  stampSchemaUid?: string;
  /**
   * JEBI_RELAYER_KEY: a tx sent by the relayer is a sponsored call. It is credited to the account
   * that signed it (recorded server-side against this card and stage), never to the relayer.
   */
  sponsor?: { relayer: string; lookup: (txHash: string) => Promise<{ account: string; shortId: string; stage: number } | null> };
}

/**
 * Verifies that `txHash` executed (one stage of) this card and returns the credits to write.
 * Throws PointsError: 400 bad input / mismatch / revert, 409 no sealed receipt yet, 502 RPC failure.
 */
export async function verifyExecution(args: VerifyArgs): Promise<VerifiedExecution> {
  const { blink } = args;
  if (typeof args.txHash !== 'string' || !TX_RE.test(args.txHash)) throw new PointsError('invalid txHash');
  const hash = args.txHash.toLowerCase() as `0x${string}`;
  let models = stageModels(blink, args);
  if (args.stage !== undefined) {
    if (!Number.isInteger(args.stage) || args.stage < 0 || args.stage >= models.length) throw new PointsError('invalid stage');
    models = [models[args.stage]];
  }

  const chainIds = [...new Set(models.map((m) => m.t.chainId))];
  if (!chainIds.some((id) => args.clientFor(id))) throw new PointsError(`unsupported chain ${chainIds.join(', ')}`);
  let found: Awaited<ReturnType<typeof fetchReceipt>> | undefined;
  let client: ReceiptClient | undefined;
  let chainId = chainIds[0];
  let pending = false;
  for (const id of chainIds) {
    const c = args.clientFor(id);
    if (!c) continue;
    try {
      found = await fetchReceipt(c, hash);
      client = c;
      chainId = id;
      break;
    } catch (e) {
      if ((e as PointsError).status === 409) { pending = true; continue; }
      throw e;
    }
  }
  if (!found || !client) throw new PointsError(pending ? 'transaction receipt not available yet — retry shortly' : 'transaction not found', 409);
  const { receipt, block } = found;
  assertNotUserOperation(receipt);
  if (receipt.status !== 'success') throw new PointsError('transaction reverted');
  const minedAt = assertAfterCreation(block, args.createdAt ?? blink.createdAt);

  const to = (receipt.to ?? '').toLowerCase();
  const from = receipt.from.toLowerCase();
  const logs = (receipt.logs ?? []) as Log[];
  const onChain = models.filter((m) => m.t.chainId === chainId);
  const cardId = cardIdOf(blink.shortId).toLowerCase();
  const routerAddr = (args.routerV2 ?? args.router)?.address.toLowerCase();

  // Routed: the router's card-bound event decides; for a program block, the routed calldata too.
  if (routerAddr && to === routerAddr) {
    const reasons: string[] = [];
    let routedTx: Awaited<ReturnType<ReceiptClient['getTransaction']>> | undefined;
    // A runner-picked stage routed for some picks only may be evidenced here too.
    for (const m of onChain.filter((x) => x.t.routed || x.t.eitherWay)) {
      const r = matchRouterEvent(m, logs, new Set(), cardId, (m.t.router ?? routerAddr), from);
      if (typeof r !== 'number') { reasons.push(r); continue; }
      if (m.block && routedCalldataChecked(m.block)) {
        if (!routedTx) {
          try { routedTx = await client.getTransaction({ hash }); } catch { throw new PointsError('rpc error reading the transaction', 502); }
        }
        const p = matchRoutedProgram(m, routedTx, from, blink.creator.toLowerCase(), logs);
        if (p) { reasons.push(p); continue; }
      }
      return { txHash: hash, executor: from, stage: m.t.index, chainId, routed: true, free: !stageMovesValue(m), ...(minedAt && { minedAt }), credits: executionCredits(from, blink.creator) };
    }
    throw new PointsError(reasons[0] ?? 'transaction does not match this card');
  }

  // Direct (possibly relayed for a sponsored step).
  let executor = from;
  let only: number | undefined;
  if (args.sponsor && from === args.sponsor.relayer.toLowerCase()) {
    const rec = await args.sponsor.lookup(hash);
    if (!rec || rec.shortId !== blink.shortId) throw new PointsError('sponsored transaction is not recorded for this card');
    executor = rec.account.toLowerCase();
    only = rec.stage;
  }
  // A direct call to the stage target counts even for a routable stage (the relayer always sends direct).
  const candidates = onChain.filter((m) => isStageTarget(m.t, to) && (only === undefined || m.t.index === only));
  if (only !== undefined && !candidates.length) throw new PointsError('sponsored transaction belongs to another stage');
  if (!candidates.length) throw new PointsError('transaction does not match this card');
  let tx: Awaited<ReturnType<ReceiptClient['getTransaction']>>;
  try { tx = await client.getTransaction({ hash }); } catch { throw new PointsError('rpc error reading the transaction', 502); }
  if (tx.from && tx.from.toLowerCase() !== from) throw new PointsError('transaction sender mismatch');
  let reason = 'transaction does not match this card';
  for (const m of candidates) {
    const r = matchDirect(m, { input: tx.input, value: tx.value ?? 0n }, executor, blink.creator.toLowerCase(), logs, args.stampSchemaUid);
    if (r === null) {
      return { txHash: hash, executor, stage: m.t.index, chainId, routed: false, free: !stageMovesValue(m), ...(minedAt && { minedAt }), credits: executionCredits(executor, blink.creator) };
    }
    reason = r;
  }
  throw new PointsError(reason);
}

// ---------------------------------------------------------------------------
// One-confirmation batches (EIP-5792 over an EIP-7702 smart account)
// ---------------------------------------------------------------------------

/** Per-stage outcome of a batch claim. */
export interface BatchStageResult {
  stage: number;
  credited: boolean;
  /** Why the stage was not credited, in plain words. */
  reason?: string;
}

export interface VerifiedBatch {
  txHash: string;
  executor: string;
  chainId: number;
  /** One entry per claimed stage, in the order claimed. */
  stages: BatchStageResult[];
  /** Every credited stage moved no value. */
  free: boolean;
  /**
   * How many credited stages moved no value. Each counts against the free-step cap on its own,
   * even when another stage of the batch paid (a dust paid step lifts nothing).
   */
  freeStages: number;
  minedAt?: Date;
  /** Summed credits for the evidenced stages (one row per account and reason). */
  credits: Credit[];
}

/** Thrown when the transaction is an ordinary call, so the caller can use the single-stage path. */
export class NotABatchError extends PointsError {}

/**
 * Verifies a batched run: one transaction the user sent to their own (EIP-7702) account that
 * executed several stages of this card. Each claimed stage needs its own evidence log (each log
 * evidences one stage): the router's card-bound event for a routed stage, or the exact event the
 * block must emit for the executor for a direct one (see the module comment). Stages that cannot
 * be evidenced that strictly are not credited, and the result says so.
 */
export async function verifyBatchExecution(args: Omit<VerifyArgs, 'stage' | 'sponsor'> & { stages: number[] }): Promise<VerifiedBatch> {
  const { blink } = args;
  if (typeof args.txHash !== 'string' || !TX_RE.test(args.txHash)) throw new PointsError('invalid txHash');
  const hash = args.txHash.toLowerCase() as `0x${string}`;
  const all = stageModels(blink, args);
  const wanted = args.stages;
  if (!Array.isArray(wanted) || wanted.length === 0 || wanted.length > all.length
    || wanted.some((n) => !Number.isInteger(n) || n < 0 || n >= all.length)
    || new Set(wanted).size !== wanted.length) throw new PointsError('invalid stages');
  const models = wanted.map((n) => all[n]);
  const chainId = models[0].t.chainId;
  if (models.some((m) => m.t.chainId !== chainId)) throw new PointsError('a batch covers stages on one chain');

  const client = args.clientFor(chainId);
  if (!client) throw new PointsError(`unsupported chain ${chainId}`);
  const { receipt, block } = await fetchReceipt(client, hash);
  assertNotUserOperation(receipt);
  if (receipt.status !== 'success') throw new PointsError('transaction reverted');
  const executor = receipt.from.toLowerCase();
  if ((receipt.to ?? '').toLowerCase() !== executor) throw new NotABatchError('transaction is not a batch sent to the sender’s own account');
  const minedAt = assertAfterCreation(block, args.createdAt ?? blink.createdAt);

  const logs = (receipt.logs ?? []) as Log[];
  const used = new Set<number>();
  const cardId = cardIdOf(blink.shortId).toLowerCase();
  const routerAddr = (args.routerV2 ?? args.router)?.address.toLowerCase();

  const stages: BatchStageResult[] = models.map((m) => {
    if (!m.t.target && !m.t.anyOf?.size) return { stage: m.t.index, credited: false, reason: 'the stage has no fixed target to check' };
    // A program block (generic entry point): its effect for the executor must be in the receipt
    // too, routed or not (the batch calldata is the wallet's, so it cannot be compared).
    const program = programLogs(m, executor);
    if (m.block && hasEncodedArgs(m.block) && !program) {
      return { stage: m.t.index, credited: false, reason: 'this step cannot be evidenced strictly in a batch; run it on its own to earn points' };
    }
    if (m.t.routed || m.t.eitherWay) {
      const r = m.t.router ?? routerAddr;
      const hit = r ? matchRouterEvent(m, logs, used, cardId, r, executor) : 'no router is configured';
      if (typeof hit === 'number') {
        if (program) {
          const why = matchProgramLogs(program, logs, used);
          if (why) return { stage: m.t.index, credited: false, reason: why };
        }
        // A shared-market buy through the router (a Pabal agent, an SAE launchpad token): the market
        // traded the card's token for the router, and the router swept it to the executor.
        const curve = matchCurveBuyLogs(m, executor, r!, logs, used);
        if (curve) return { stage: m.t.index, credited: false, reason: curve };
        used.add(hit);
        return { stage: m.t.index, credited: true };
      }
      // A stage that may also have been built direct falls through to the direct evidence.
      if (!m.t.eitherWay) return { stage: m.t.index, credited: false, reason: hit };
    }
    if (program) {
      const why = matchProgramLogs(program, logs, used);
      return why ? { stage: m.t.index, credited: false, reason: why } : { stage: m.t.index, credited: true };
    }
    const curve = matchCurveBuyLogs(m, executor, executor, logs, used);
    if (curve !== undefined) return curve ? { stage: m.t.index, credited: false, reason: curve } : { stage: m.t.index, credited: true };
    if (m.legacy?.kind === 'transfer' || m.block?.abi === '') {
      return { stage: m.t.index, credited: false, reason: 'a plain ETH send cannot be evidenced in a batch' };
    }
    const want = expectedLog(m, executor, args.stampSchemaUid);
    if (!want) return { stage: m.t.index, credited: false, reason: 'this step cannot be evidenced strictly in a batch; run it on its own to earn points' };
    const i = findLog(logs, used, want);
    if (i < 0) return { stage: m.t.index, credited: false, reason: 'the event this step must emit for your account is not in the transaction' };
    used.add(i);
    return { stage: m.t.index, credited: true };
  });

  const credited = stages.filter((s) => s.credited);
  if (credited.length === 0) throw new PointsError('no claimed stage is evidenced by the transaction');
  const freeStages = credited.filter((s) => !stageMovesValue(all[s.stage])).length;
  const free = freeStages === credited.length;
  const credits = executionCredits(executor, blink.creator).map((c) => ({ ...c, points: c.points * credited.length }));
  return { txHash: hash, executor, chainId, stages, free, freeStages, ...(minedAt && { minedAt }), credits };
}
