import { decodeErrorResult, decodeFunctionData, encodeFunctionData, parseAbi, type Hex } from 'viem';
import type { TxPayload } from './types';

/**
 * Sending a step's transactions one at a time, safely (both card runners: the site's
 * useCardRunner and the extension's runner). Pure, with the RPC injected, so it is unit-tested.
 *
 * Why it exists: an ERC-20 approve followed immediately by the call that spends it. When the call
 * reaches the wallet before the wallet's RPC has seen the approve's state (a Flashblocks receipt
 * is a ~200 ms preconfirmation, not a sealed block), the wallet's own eth_estimateGas reverts and
 * MetaMask falls back to a huge gas limit that the GIWA RPC refuses ("gas limit too high"). So:
 *  1. approvals the existing allowance already covers are skipped (a retry used to approve again);
 *  2. after an approve, the runner waits until `allowance` is visible through its own RPC;
 *  3. the call's gas is estimated through that RPC and passed to the wallet with a margin; a
 *     revert there stops the step with a readable reason instead of handing the wallet a call
 *     that cannot succeed; a transport failure leaves the wallet to estimate, as before.
 */

/** One JSON-RPC read: resolves with `result`, throws with the node's message (and revert data). */
export type RpcRead = (method: string, params: unknown[]) => Promise<unknown>;

const ERC20 = parseAbi([
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
]);

/** The token, spender and amount of an `approve(spender, amount)` payload; null for anything else. */
export function decodeApproval(tx: Pick<TxPayload, 'to' | 'data'>): { token: `0x${string}`; spender: `0x${string}`; amount: bigint } | null {
  try {
    const { functionName, args } = decodeFunctionData({ abi: ERC20, data: tx.data });
    if (functionName !== 'approve') return null;
    const [spender, amount] = args as readonly [`0x${string}`, bigint];
    return { token: tx.to, spender, amount };
  } catch {
    return null;
  }
}

/** `token.allowance(owner, spender)` at the latest block; null when it cannot be read. */
export async function readAllowance(read: RpcRead, token: string, owner: string, spender: string): Promise<bigint | null> {
  try {
    const data = encodeFunctionData({ abi: ERC20, functionName: 'allowance', args: [owner as `0x${string}`, spender as `0x${string}`] });
    const res = await read('eth_call', [{ to: token, data }, 'latest']);
    return typeof res === 'string' && /^0x[0-9a-fA-F]+$/.test(res) ? BigInt(res.slice(0, 66)) : null;
  } catch {
    return null;
  }
}

/**
 * The approvals still to send: an approve whose allowance is already at least its amount is
 * dropped. An allowance that cannot be read keeps its approve (never skip on doubt).
 */
export async function approvalsStillNeeded(read: RpcRead, owner: string, approvals: readonly TxPayload[]): Promise<TxPayload[]> {
  const out: TxPayload[] = [];
  for (const tx of approvals) {
    const a = decodeApproval(tx);
    if (!a || a.amount === 0n) {
      out.push(tx);
      continue;
    }
    const current = await readAllowance(read, a.token, owner, a.spender);
    if (current === null || current < a.amount) out.push(tx);
  }
  return out;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * After an approve confirmed: polls `allowance` through the runner's RPC until it covers the
 * approved amount, or `timeoutMs` passes. True when it is visible. A payload that is not an
 * approve resolves true at once.
 */
export async function waitForAllowance(
  read: RpcRead, owner: string, approval: Pick<TxPayload, 'to' | 'data'>,
  opts: { timeoutMs?: number; intervalMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<boolean> {
  const a = decodeApproval(approval);
  if (!a) return true;
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.timeoutMs ?? 20_000);
  for (;;) {
    const current = await readAllowance(read, a.token, owner, a.spender);
    if (current !== null && current >= a.amount) return true;
    if (now() >= deadline) return false;
    await sleep(opts.intervalMs ?? 1_000);
  }
}

// ---------------------------------------------------------------------------
// Gas
// ---------------------------------------------------------------------------

export type GasEstimate =
  /** `gas`: the estimate plus the margin, to pass to eth_sendTransaction. */
  | { kind: 'ok'; gas: bigint; estimate: bigint }
  /** The call would revert: `message` is a readable reason. Do not send. */
  | { kind: 'revert'; message: string }
  /** The node says the balance cannot cover value + gas. */
  | { kind: 'funds' }
  /** The estimate could not be had (network, rate limit…): send without `gas`, as before. */
  | { kind: 'unavailable'; reason: string };

/** Every message, short message, details and data string of an error and its causes. */
export function errorText(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; cur && i < 8; i++) {
    if (typeof cur === 'string') {
      parts.push(cur);
      break;
    }
    const o = cur as { message?: unknown; shortMessage?: unknown; details?: unknown; data?: unknown; name?: unknown };
    for (const v of [o.name, o.shortMessage, o.message, o.details]) if (typeof v === 'string') parts.push(v);
    if (typeof o.data === 'string') parts.push(o.data);
    else if (o.data && typeof o.data === 'object' && typeof (o.data as { data?: unknown }).data === 'string') parts.push((o.data as { data: string }).data);
    cur = (cur as { cause?: unknown }).cause;
  }
  return parts.join(' ') || String(err);
}

const REVERT_RE = /execution reverted|reverted|revert|VM Exception|invalid opcode|out of gas/i;
const FUNDS_RE = /insufficient funds|exceeds the balance|insufficient balance for transfer/i;

/** Errors a revert may carry: JebiRouter's custom errors and OpenZeppelin's ERC-20 errors. */
const KNOWN_ERRORS = parseAbi([
  'error FeeAboveMax(uint16 feeBps, uint16 maxFeeBps)',
  'error CallNotAllowed(address target, bytes4 selector)',
  'error NotAContract(address target)',
  'error ZeroAmount()',
  'error InvalidToken(address token)',
  'error ReceivedTooLittle(uint256 received, uint256 fee)',
  'error SpentTooMuch(uint256 spent, uint256 approved)',
  'error BalanceDecreased(address token)',
  'error EnforcedPause()',
  'error InvalidRecipient(address recipient)',
  'error InvalidCreator(address creator)',
  'error TargetNotAllowed(address target)',
  'error SafeERC20FailedOperation(address token)',
  'error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)',
  'error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)',
  'error FailedCall()',
  'error AddressInsufficientBalance(address account)',
  'error InsufficientBalance(uint256 balance, uint256 needed)',
]);

function decodeKnown(data: Hex): string | null {
  try {
    const { errorName, args } = decodeErrorResult({ abi: KNOWN_ERRORS, data });
    switch (errorName as string) {
      case 'Error': return `the contract said: ${String((args as readonly unknown[])[0])}`;
      case 'Panic': return 'the contract hit an internal error';
      case 'FeeAboveMax': return 'the JEBI commission changed since this card was loaded; reload the page and try again';
      case 'EnforcedPause': return 'the JEBI router is paused right now';
      case 'CallNotAllowed':
      case 'TargetNotAllowed': return 'this call is not enabled on the JEBI router';
      case 'ZeroAmount': return 'the amount is zero';
      case 'ReceivedTooLittle': return 'the amount is too small to cover the JEBI commission';
      case 'ERC20InsufficientAllowance':
      case 'SafeERC20FailedOperation': return 'the token approval does not cover this amount yet';
      case 'ERC20InsufficientBalance':
      case 'InsufficientBalance':
      case 'AddressInsufficientBalance': return 'your balance does not cover this amount';
      case 'BalanceDecreased':
      case 'SpentTooMuch': return 'the app tried to take more than this call allows';
      default: return `the contract refused it (${errorName})`;
    }
  } catch {
    return null;
  }
}

/** A readable reason for a revert, from the revert data or the node's message. */
export function revertReason(text: string): string {
  for (const m of text.matchAll(/0x[0-9a-fA-F]{8,}/g)) {
    const hex = m[0];
    if ((hex.length - 10) % 64 !== 0) continue;
    const known = decodeKnown(hex as Hex);
    if (known) return known;
  }
  const said = /execution reverted:\s*([^\n]{1,160}?)(?:\s+0x[0-9a-fA-F]*)?$/im.exec(text)?.[1]?.trim();
  if (said && !/^0x/i.test(said)) return `the contract said: ${said}`;
  return 'the contract rejected it';
}

/** The message a card shows for a call whose estimate reverted (nothing was sent). */
export function revertMessage(text: string): string {
  const reason = revertReason(text);
  return `This step would fail on chain: ${reason}. Nothing was sent. Check the amount and your balance, then retry.`;
}

/** Classifies an eth_estimateGas failure. */
export function classifyEstimateError(err: unknown): Exclude<GasEstimate, { kind: 'ok' }> {
  const text = errorText(err);
  const code = (err as { code?: unknown })?.code;
  if (FUNDS_RE.test(text)) return { kind: 'funds' };
  if (code === 3 || code === -32015 || REVERT_RE.test(text)) return { kind: 'revert', message: revertMessage(text) };
  return { kind: 'unavailable', reason: text.split('\n')[0].slice(0, 200) };
}

/** Default gas margin over the estimate, in percent. */
export const GAS_MARGIN_PCT = 25;

/**
 * eth_estimateGas for `tx` from `from` (value included) through the runner's RPC, with a margin
 * (+25% by default). `retries` re-asks a revert a few times, `retryMs` apart: right after an
 * approve the node behind a load balancer may still be a block behind.
 */
export async function estimateCallGas(
  read: RpcRead, from: string, tx: Pick<TxPayload, 'to' | 'data' | 'value'>,
  opts: { marginPct?: number; retries?: number; retryMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<GasEstimate> {
  const sleep = opts.sleep ?? defaultSleep;
  const call = {
    from, to: tx.to,
    data: tx.data && (tx.data as string) !== '' ? tx.data : '0x',
    value: `0x${BigInt(tx.value || '0').toString(16)}`,
  };
  let last: Exclude<GasEstimate, { kind: 'ok' }> = { kind: 'unavailable', reason: 'not asked' };
  const tries = 1 + Math.max(0, opts.retries ?? 0);
  for (let i = 0; i < tries; i++) {
    try {
      const res = await read('eth_estimateGas', [call]);
      if (typeof res !== 'string' || !/^0x[0-9a-fA-F]+$/.test(res)) return { kind: 'unavailable', reason: 'no estimate in the answer' };
      const estimate = BigInt(res);
      if (estimate === 0n) return { kind: 'unavailable', reason: 'zero estimate' };
      const gas = (estimate * BigInt(100 + (opts.marginPct ?? GAS_MARGIN_PCT)) + 99n) / 100n;
      return { kind: 'ok', gas, estimate };
    } catch (err) {
      last = classifyEstimateError(err);
      if (last.kind !== 'revert') return last;
      if (i + 1 < tries) await sleep(opts.retryMs ?? 1_500);
    }
  }
  return last;
}

/** `0x…` hex quantity for a gas limit, as eth_sendTransaction wants it. */
export const toHexQuantity = (v: bigint): `0x${string}` => `0x${v.toString(16)}`;

/**
 * A readable message for a send that the wallet or its RPC refused for a reason the runner can
 * explain, or null. "gas limit too high": the wallet could not estimate (usually because the
 * previous step had not reached its RPC yet) and fell back to a limit the network refuses.
 */
export function sendFailureMessage(err: unknown): string | null {
  const text = errorText(err);
  if (/gas limit too high|exceeds block gas limit|intrinsic gas too high|gas limit reached/i.test(text)) {
    return 'The wallet asked for a gas limit the network refused, usually because the previous step had not reached the network yet. Nothing was sent. Wait a few seconds and press Retry.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// One step, one transaction at a time
// ---------------------------------------------------------------------------

export type SendOutcome = 'success' | 'reverted' | 'timeout';

/** What runStepSends needs from a runner: its RPC, the wallet, and the receipt wait. */
export interface StepSendIo {
  account: string;
  /** The runner's own RPC for a chain (not the wallet's). */
  readFor: (chainId: number) => RpcRead;
  /** Hands one transaction to the wallet (with an explicit gas limit when given); returns its hash. */
  send: (tx: TxPayload, kind: 'approval' | 'call', gas?: bigint) => Promise<string>;
  /** Follows a sent transaction to its receipt. */
  wait: (hash: string, tx: TxPayload, kind: 'approval' | 'call') => Promise<SendOutcome>;
  /** Called just before an approve is skipped because the allowance already covers it. */
  onSkip?: (tx: TxPayload) => void;
  sleep?: (ms: number) => Promise<void>;
  /** How long to wait for an approve's allowance to show through the RPC (default 20 s). */
  allowanceTimeoutMs?: number;
}

export type StepResult =
  | { kind: 'done'; hash: string }
  /** An approve or the call failed on chain, or its receipt did not come. */
  | { kind: 'failed'; which: 'approval' | 'call'; outcome: Exclude<SendOutcome, 'success'>; hash: string }
  /** Our estimate says the call reverts: nothing (beyond any approve) was sent. */
  | { kind: 'would-revert'; message: string }
  /** Our estimate says the balance does not cover value + gas. */
  | { kind: 'funds' };

/**
 * Sends a step's approvals (skipping those the allowance already covers; each confirmed and its
 * allowance visible before going on) and then its call with an explicit, estimated gas limit.
 */
export async function runStepSends(io: StepSendIo, approvals: readonly TxPayload[], transaction: TxPayload, stageChainId: number): Promise<StepResult> {
  const chainOf = (tx: TxPayload) => tx.chainId ?? stageChainId;
  const pending: TxPayload[] = [];
  for (const a of approvals) {
    const [still] = await approvalsStillNeeded(io.readFor(chainOf(a)), io.account, [a]);
    if (still) pending.push(still);
    else io.onSkip?.(a);
  }
  for (const a of pending) {
    const hash = await io.send(a, 'approval');
    const outcome = await io.wait(hash, a, 'approval');
    if (outcome !== 'success') return { kind: 'failed', which: 'approval', outcome, hash };
    // A receipt (possibly a Flashblocks preconfirmation) is not yet state every RPC serves.
    await waitForAllowance(io.readFor(chainOf(a)), io.account, a, { timeoutMs: io.allowanceTimeoutMs ?? 20_000, sleep: io.sleep });
  }
  const est = await estimateCallGas(io.readFor(chainOf(transaction)), io.account, transaction, {
    retries: pending.length ? 2 : 0, sleep: io.sleep,
  });
  if (est.kind === 'revert') return { kind: 'would-revert', message: est.message };
  if (est.kind === 'funds') return { kind: 'funds' };
  const hash = await io.send(transaction, 'call', est.kind === 'ok' ? est.gas : undefined);
  const outcome = await io.wait(hash, transaction, 'call');
  if (outcome !== 'success') return { kind: 'failed', which: 'call', outcome, hash };
  return { kind: 'done', hash };
}
