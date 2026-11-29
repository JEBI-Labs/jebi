/**
 * Flashblocks-fast confirmation (build variable WXT_FLASHBLOCKS_RPC, the extension's mirror of the
 * site's NEXT_PUBLIC_FLASHBLOCKS_RPC). GIWA's Flashblocks RPC serves receipts from ~200 ms
 * preconfirmations; when the variable is set, a GIWA receipt from it also counts as "confirmed"
 * for the card's display. Points are still claimed against the canonical RPC (the server checks),
 * and when the variable is unset nothing here runs. Pure, so it is unit-tested.
 */

/** The configured Flashblocks endpoint, or undefined (feature off). Same rule as the site. */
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

/**
 * The first settled answer of a canonical wait and an optional fast wait. A fast wait that times out
 * (or fails) never decides: the canonical wait does. Losers are told to stop through the signal.
 */
export function raceReceipt(
  canonical: (signal: AbortSignal) => Promise<ReceiptOutcome>,
  fast: ((signal: AbortSignal) => Promise<ReceiptOutcome>) | undefined,
): Promise<{ outcome: ReceiptOutcome; source: 'canonical' | 'flashblocks' }> {
  const controller = new AbortController();
  if (!fast) return canonical(controller.signal).then((outcome) => ({ outcome, source: 'canonical' as const }));
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (outcome: ReceiptOutcome, source: 'canonical' | 'flashblocks') => {
      if (done) return;
      done = true;
      controller.abort();
      resolve({ outcome, source });
    };
    canonical(controller.signal).then((o) => finish(o, 'canonical'), (e) => { if (!done) { done = true; controller.abort(); reject(e); } });
    fast(controller.signal).then((o) => { if (o !== 'timeout') finish(o, 'flashblocks'); }, () => {});
  });
}
