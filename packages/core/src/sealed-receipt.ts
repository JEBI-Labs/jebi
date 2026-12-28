/**
 * Receipts an application may act on. GIWA's RPC (Flashblocks) returns a transaction's receipt before
 * its block is sealed: that receipt has a provisional `blockHash` that never becomes a block, and
 * its status and logs can still differ from the sealed result. So a receipt counts only when
 * eth_getBlockByHash finds the block of THIS receipt. Comparing heights is not enough: a sealed
 * block at the same height does not mean the receipt in hand describes it.
 *
 * On chains without preconfirmations (Ethereum Sepolia) the block is found at once.
 */
import type { Hex } from 'viem';

/** The subset of a viem PublicClient this needs. Raw RPC adapters may return null. */
export interface SealedReceiptClient<R, B> {
  getTransactionReceipt(args: { hash: Hex }): Promise<R | null>;
  getBlock(args: { blockHash: Hex }): Promise<B | null>;
}

export type ReceiptLookup<R, B> =
  | { state: 'sealed'; receipt: R; block: B }
  /** There is a receipt, but its block is not sealed: the outcome can still change. Ask again. */
  | { state: 'preconfirmed' }
  | { state: 'missing' };

const HASH_RE = /^0x[0-9a-fA-F]{64}$/;

/** viem's "no such receipt / block", as opposed to a failed request. */
function isAbsent(e: unknown): boolean {
  const name = (e as { name?: string })?.name ?? '';
  return name === 'TransactionReceiptNotFoundError' || name === 'BlockNotFoundError';
}

/** Reads a receipt and whether its block is sealed. Throws only when an RPC request fails. */
export async function lookupReceipt<R extends { blockHash?: Hex | null }, B>(
  client: SealedReceiptClient<R, B>, hash: Hex,
): Promise<ReceiptLookup<R, B>> {
  let receipt: R | null;
  try {
    receipt = await client.getTransactionReceipt({ hash });
  } catch (e) {
    if (isAbsent(e)) return { state: 'missing' };
    throw e;
  }
  if (!receipt) return { state: 'missing' };
  // Without a valid hash viem would read the latest block, which says nothing about this receipt.
  if (!receipt.blockHash || !HASH_RE.test(receipt.blockHash)) return { state: 'preconfirmed' };
  try {
    const block = await client.getBlock({ blockHash: receipt.blockHash });
    return block === null ? { state: 'preconfirmed' } : { state: 'sealed', receipt, block };
  } catch (e) {
    if (isAbsent(e)) return { state: 'preconfirmed' };
    throw e;
  }
}
