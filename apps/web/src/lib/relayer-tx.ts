/**
 * The relayer key's transaction lifecycle (web audit: "relayer nonce wedge", production-readiness),
 * shared by the sponsored-call path and the private bundler:
 *
 *  - single writer: every send takes the advisory lock `relayer:<address>` in a database
 *    transaction, so concurrent requests AND several instances serialise on one nonce sequence;
 *  - explicit nonce = max(chain pending nonce, highest live row + 1), explicit gas and fees: the
 *    transaction is signed locally, its hash is written as a row BEFORE it is broadcast;
 *  - reconciliation: "sent" rows are checked against sealed receipts (mined / reverted) and the
 *    matching SponsoredCall rows follow. A row whose receipt is only preconfirmed, or could not be
 *    read, is left as it is: not settled, not replaced, not dropped;
 *  - replacement: a transaction unmined after `stuckSeconds` is re-sent with the same nonce and fees
 *    raised by 25% (at most `maxReplacements` times, never above the fee ceiling × 2); after that
 *    it is marked "stuck" and the queue reports unhealthy, which pauses sponsorship until an
 *    operator clears it (docs/operations.md).
 *
 * Pure over injected chain/signer/store, so the logic is unit-tested without a node.
 */
import { keccak256, type Hex, type TransactionSerializableEIP1559 } from 'viem';
import type { PrismaClient } from '@prisma/client';
import type { RelayerTxPolicy } from './config';
import { withLock, type Tx } from './reservation';
import { logEvent } from './log';

export interface RelayerChain {
  chainId: number;
  /** eth_getTransactionCount(address, 'pending'). */
  pendingNonce(address: Hex): Promise<number>;
  /** eth_getTransactionCount(address, 'latest'). */
  minedNonce(address: Hex): Promise<number>;
  /** Base fee of the latest block (wei). */
  baseFee(): Promise<bigint>;
  sendRaw(serialized: Hex): Promise<Hex>;
  /**
   * Status of the sealed receipt; 'preconfirmed' while its block is not sealed (the outcome can
   * still change); null when there is no receipt. Throws when the RPC fails.
   */
  receipt(hash: Hex): Promise<'success' | 'reverted' | 'preconfirmed' | null>;
}

export interface RelayerSigner {
  address: Hex;
  sign(tx: TransactionSerializableEIP1559): Promise<Hex>;
}

export interface RelayRequest {
  kind: 'relay' | 'bundle';
  /** SponsoredCall.id the transaction belongs to. */
  refId?: string;
  to: Hex;
  data: Hex;
  value: bigint;
  gas: bigint;
  /** Omit to price from the current base fee (2 × base + tip, capped). */
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
}

export interface RelayerRow {
  id: string; sender: string; nonce: number; kind: string; refId: string | null;
  to: string; data: string; value: string; gas: string; maxFeePerGas: string; maxPriorityFeePerGas: string;
  txHash: string; prevHashes: string; status: string; attempts: number; createdAt: Date;
}

export class RelayerPaused extends Error {
  override name = 'RelayerPaused';
}

/** The relayer's price for a call: 2 × basefee + tip, never above the ceiling. */
export function relayerFees(baseFee: bigint, policy: RelayerTxPolicy): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  const tip = policy.tip < policy.maxFeePerGas ? policy.tip : policy.maxFeePerGas;
  let max = baseFee * 2n + tip;
  if (max > policy.maxFeePerGas) max = policy.maxFeePerGas;
  if (max < baseFee + 1n) throw new RelayerPaused('gas price above the relayer ceiling');
  return { maxFeePerGas: max, maxPriorityFeePerGas: tip > max ? max : tip };
}

/** Next nonce: never below the chain's pending count, never reusing a live row. */
export function nextNonce(chainPending: number, highestLive: number | null): number {
  return Math.max(chainPending, highestLive === null ? 0 : highestLive + 1);
}

/** Bumped fees for a replacement: +25% on both (nodes need ≥ +10%), capped at 2 × ceiling. */
export function bumpFees(maxFee: bigint, tip: bigint, ceiling: bigint): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  const cap = ceiling * 2n;
  const up = (v: bigint) => (v * 125n) / 100n + 1n;
  let maxFeePerGas = up(maxFee);
  let maxPriorityFeePerGas = up(tip);
  if (maxFeePerGas > cap) maxFeePerGas = cap;
  if (maxPriorityFeePerGas > maxFeePerGas) maxPriorityFeePerGas = maxFeePerGas;
  return { maxFeePerGas, maxPriorityFeePerGas };
}

export interface QueueHealth {
  /** Transactions broadcast and not yet mined. */
  pending: number;
  /** Transactions that could not be replaced any further: sponsorship is paused. */
  stuck: number;
  /** Age of the oldest pending transaction, seconds (0 when none). */
  oldestPendingSeconds: number;
  healthy: boolean;
}

/** The store, over Prisma. Methods that take `tx` run inside the relayer lock. */
export interface RelayerStore {
  highestLiveNonce(tx: Tx, sender: string): Promise<number | null>;
  pendingCount(tx: Tx | null, sender: string): Promise<number>;
  insert(tx: Tx, row: Omit<RelayerRow, 'id' | 'createdAt' | 'attempts' | 'prevHashes'>): Promise<string>;
  update(tx: Tx | null, id: string, data: Partial<RelayerRow>): Promise<void>;
  open(sender: string, limit: number): Promise<RelayerRow[]>;
  health(sender: string, now: Date, maxPending: number): Promise<QueueHealth>;
  /** The SponsoredCall rows follow their transaction. */
  settle(refId: string, status: 'mined' | 'reverted', txHash: string): Promise<void>;
}

export function prismaRelayerStore(db: PrismaClient): RelayerStore {
  const c = (tx: Tx | null) => (tx ?? db) as Tx;
  return {
    async highestLiveNonce(tx, sender) {
      const r = await tx.relayerTx.findFirst({ where: { sender, status: { not: 'failed' } }, orderBy: { nonce: 'desc' }, select: { nonce: true } });
      return r ? r.nonce : null;
    },
    pendingCount: (tx, sender) => c(tx).relayerTx.count({ where: { sender, status: { in: ['sending', 'sent'] } } }),
    async insert(tx, row) {
      const r = await tx.relayerTx.create({ data: row });
      return r.id;
    },
    async update(tx, id, data) {
      await c(tx).relayerTx.update({ where: { id }, data });
    },
    open: (sender, limit) => db.relayerTx.findMany({ where: { sender, status: { in: ['sending', 'sent', 'stuck'] } }, orderBy: { nonce: 'asc' }, take: limit }),
    async health(sender, now, maxPending) {
      const [pending, stuck, oldest] = await Promise.all([
        db.relayerTx.count({ where: { sender, status: { in: ['sending', 'sent'] } } }),
        db.relayerTx.count({ where: { sender, status: 'stuck' } }),
        db.relayerTx.findFirst({ where: { sender, status: { in: ['sending', 'sent'] } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      ]);
      const oldestPendingSeconds = oldest ? Math.max(0, Math.floor((now.getTime() - oldest.createdAt.getTime()) / 1000)) : 0;
      return { pending, stuck, oldestPendingSeconds, healthy: stuck === 0 && pending < maxPending };
    },
    async settle(refId, status, txHash) {
      await db.sponsoredCall.updateMany({ where: { id: refId }, data: { status, txHash: txHash.toLowerCase() } });
    },
  };
}

export interface RelayerDeps {
  chain: RelayerChain;
  signer: RelayerSigner;
  store: RelayerStore;
  /** Runs `fn` holding the single-writer lock for this relayer (Prisma: withLock). */
  locked: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  policy: RelayerTxPolicy;
  now: () => Date;
}

export function prismaRelayerDeps(db: PrismaClient, chain: RelayerChain, signer: RelayerSigner, policy: RelayerTxPolicy): RelayerDeps {
  return {
    chain, signer, policy, store: prismaRelayerStore(db), now: () => new Date(),
    locked: (fn) => withLock(db, `relayer:${signer.address.toLowerCase()}`, fn, 30_000),
  };
}

const isAlreadyKnown = (e: unknown) => /already known|already imported|known transaction/i.test(String((e as Error)?.message ?? e));

/**
 * Sends one relayer transaction through the single writer. Returns the hash. Throws RelayerPaused
 * when the queue is unhealthy (caller answers "sponsorship paused"), or the broadcast error.
 */
export async function sendRelayed(req: RelayRequest, d: RelayerDeps): Promise<Hex> {
  const sender = d.signer.address.toLowerCase();
  await reconcile(d).catch(() => {}); // best effort: settle what is already mined first
  return d.locked(async (tx) => {
    if ((await d.store.pendingCount(tx, sender)) >= d.policy.maxPending) throw new RelayerPaused('relayer queue is full');
    const [pending, highest] = await Promise.all([d.chain.pendingNonce(d.signer.address), d.store.highestLiveNonce(tx, sender)]);
    const nonce = nextNonce(pending, highest);
    const fees = req.maxFeePerGas !== undefined && req.maxPriorityFeePerGas !== undefined
      ? { maxFeePerGas: req.maxFeePerGas, maxPriorityFeePerGas: req.maxPriorityFeePerGas }
      : relayerFees(await d.chain.baseFee(), d.policy);
    const unsigned: TransactionSerializableEIP1559 = {
      type: 'eip1559', chainId: d.chain.chainId, nonce, to: req.to, data: req.data, value: req.value, gas: req.gas, ...fees,
    };
    const raw = await d.signer.sign(unsigned);
    const hash = keccak256(raw);
    const id = await d.store.insert(tx, {
      sender, nonce, kind: req.kind, refId: req.refId ?? null, to: req.to.toLowerCase(), data: req.data, value: req.value.toString(),
      gas: req.gas.toString(), maxFeePerGas: fees.maxFeePerGas.toString(), maxPriorityFeePerGas: fees.maxPriorityFeePerGas.toString(),
      txHash: hash, status: 'sending',
    });
    try {
      await d.chain.sendRaw(raw);
    } catch (e) {
      if (!isAlreadyKnown(e)) {
        await d.store.update(tx, id, { status: 'failed' });
        logEvent('relayer_send_failed', { kind: req.kind, nonce, reason: String((e as Error)?.message ?? e).split('\n')[0].slice(0, 200) }, 'warn');
        throw e;
      }
    }
    await d.store.update(tx, id, { status: 'sent' });
    logEvent('relayer_sent', { kind: req.kind, nonce, txHash: hash, gas: req.gas, maxFeePerGas: fees.maxFeePerGas });
    return hash;
  });
}

/**
 * The sealed outcome among a row's hashes; 'wait' when one is preconfirmed or could not be read
 * (nothing may be concluded yet); null when none has a receipt.
 */
async function outcomeOf(chain: RelayerChain, hashes: Hex[]): Promise<{ status: 'success' | 'reverted'; hash: Hex } | 'wait' | null> {
  let wait = false;
  for (const hash of hashes) {
    const status = await chain.receipt(hash).catch(() => 'unreadable' as const);
    if (status === 'success' || status === 'reverted') return { status, hash };
    if (status !== null) wait = true;
  }
  return wait ? 'wait' : null;
}

/**
 * Settles broadcast rows against sealed receipts; replaces (or marks stuck) the ones that waited too long.
 * Safe to call from anywhere (each send, GET /api/health); bounded to `limit` rows.
 */
export async function reconcile(d: RelayerDeps, limit = 10): Promise<{ settled: number; replaced: number; stuck: number }> {
  const sender = d.signer.address.toLowerCase();
  const rows = await d.store.open(sender, limit);
  const out = { settled: 0, replaced: 0, stuck: 0 };
  if (!rows.length) return out;
  const now = d.now();
  for (const r of rows) {
    const hashes = [r.txHash, ...r.prevHashes.split(',').filter(Boolean)] as Hex[];
    const settle = async (o: { status: 'success' | 'reverted'; hash: Hex }) => {
      const s = o.status === 'success' ? 'mined' : 'reverted';
      await d.store.update(null, r.id, { status: s, txHash: o.hash });
      if (r.refId) await d.store.settle(r.refId, s, o.hash);
      logEvent('relayer_settled', { kind: r.kind, nonce: r.nonce, txHash: o.hash, status: s });
      out.settled++;
    };
    const outcome = await outcomeOf(d.chain, hashes);
    if (outcome === 'wait') continue;
    if (outcome) { await settle(outcome); continue; }
    if (now.getTime() - r.createdAt.getTime() < d.policy.stuckSeconds * 1000 * r.attempts) continue;
    if ((await d.chain.minedNonce(d.signer.address).catch(() => -1)) > r.nonce) {
      // Our own transaction may have been mined since the receipts were read: look once more.
      const late = await outcomeOf(d.chain, hashes);
      if (late === 'wait') continue;
      if (late) { await settle(late); continue; }
      // The nonce was used by something we did not see (e.g. a replacement by another instance): drop it.
      await d.store.update(null, r.id, { status: 'failed' });
      if (r.refId) await d.store.settle(r.refId, 'reverted', r.txHash);
      logEvent('relayer_nonce_consumed', { nonce: r.nonce, txHash: r.txHash }, 'warn');
      continue;
    }
    if (r.attempts > d.policy.maxReplacements) {
      if (r.status !== 'stuck') {
        await d.store.update(null, r.id, { status: 'stuck' });
        logEvent('relayer_stuck', { kind: r.kind, nonce: r.nonce, txHash: r.txHash, attempts: r.attempts }, 'error');
      }
      out.stuck++;
      continue;
    }
    const fees = bumpFees(BigInt(r.maxFeePerGas), BigInt(r.maxPriorityFeePerGas), d.policy.maxFeePerGas);
    try {
      const raw = await d.signer.sign({
        type: 'eip1559', chainId: d.chain.chainId, nonce: r.nonce, to: r.to as Hex, data: r.data as Hex,
        value: BigInt(r.value), gas: BigInt(r.gas), ...fees,
      });
      const hash = keccak256(raw);
      await d.chain.sendRaw(raw).catch((e) => { if (!isAlreadyKnown(e)) throw e; });
      await d.store.update(null, r.id, {
        txHash: hash, prevHashes: hashes.join(','), attempts: r.attempts + 1,
        maxFeePerGas: fees.maxFeePerGas.toString(), maxPriorityFeePerGas: fees.maxPriorityFeePerGas.toString(),
      });
      logEvent('relayer_replaced', { kind: r.kind, nonce: r.nonce, txHash: hash, attempt: r.attempts + 1, maxFeePerGas: fees.maxFeePerGas }, 'warn');
      out.replaced++;
    } catch (e) {
      logEvent('relayer_replace_failed', { nonce: r.nonce, reason: String((e as Error)?.message ?? e).split('\n')[0].slice(0, 200) }, 'warn');
    }
  }
  return out;
}
