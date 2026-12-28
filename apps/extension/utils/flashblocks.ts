import { lookupReceipt, type SealedReceiptClient } from '@jebi/core';
import type { Hex } from 'viem';

/** The configured endpoint for early progress, or undefined. */
export function flashblocksRpc(env: string | undefined): string | undefined {
  const url = env?.trim();
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? url : undefined;
  } catch {
    return undefined;
  }
}

export type ReceiptOutcome = 'success' | 'reverted' | 'timeout';

export interface RpcReceipt {
  blockHash?: Hex | null;
  status?: string;
}

const hasStatus = (receipt: RpcReceipt | null): receipt is RpcReceipt & { status: '0x1' | '0x0' } =>
  receipt?.status === '0x1' || receipt?.status === '0x0';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A fast receipt may signal progress. Only the receipt's sealed block decides the outcome. */
export async function waitForSealedReceipt(
  hash: Hex,
  canonical: SealedReceiptClient<RpcReceipt, { hash: Hex }>,
  options: {
    fast?: () => Promise<RpcReceipt | null>;
    onPreconfirmed?: () => void;
    intervalMs?: number;
    attempts?: number;
  } = {},
): Promise<ReceiptOutcome> {
  const { fast, onPreconfirmed, intervalMs = 2_500, attempts = 72 } = options;
  let complete = false;
  let sawPreconfirmation = false;
  const announce = () => {
    if (complete || sawPreconfirmation) return;
    sawPreconfirmation = true;
    onPreconfirmed?.();
  };
  if (fast && onPreconfirmed) {
    void (async () => {
      for (let i = 0; i < 240 && !complete && !sawPreconfirmation; i++) {
        const receipt = await fast().catch(() => null);
        if (hasStatus(receipt)) return announce();
        if (!complete && !sawPreconfirmation) await sleep(250);
      }
    })();
  }
  try {
    for (let i = 0; i < attempts; i++) {
      if (i > 0) await sleep(intervalMs);
      const found = await lookupReceipt(canonical, hash).catch(() => null);
      if (found?.state === 'preconfirmed') announce();
      if (found?.state === 'sealed' && hasStatus(found.receipt)) {
        return found.receipt.status === '0x1' ? 'success' : 'reverted';
      }
    }
    return 'timeout';
  } finally {
    complete = true;
  }
}
