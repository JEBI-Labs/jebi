/**
 * Flashblocks-fast confirmation (NEXT_PUBLIC_FLASHBLOCKS_RPC). GIWA's Flashblocks RPC serves
 * receipts from ~200 ms preconfirmations, before the 1 s block is sealed. When the variable is set,
 * the card runner treats the first receipt from either the canonical RPC or the Flashblocks RPC as
 * "confirmed" for the UI. Points are still claimed against the canonical RPC (409 → retry), and
 * when the variable is unset nothing here runs.
 *
 * Trade-off: a preconfirmation is the sequencer's promise, not a sealed block. On an OP Stack
 * chain with a single sequencer a preconfirmed transaction is very unlikely to be dropped, but a
 * sequencer restart or reorg can still do it — fine for a "confirmed" tick, not for settlement.
 */

/** The configured Flashblocks endpoint, or undefined (feature off). */
export function flashblocksRpc(env: string | undefined = process.env.NEXT_PUBLIC_FLASHBLOCKS_RPC): string | undefined {
  const url = env?.trim();
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? url : undefined;
  } catch {
    return undefined;
  }
}

export interface RaceReceipt {
  ok: boolean;
  /** Which source answered first. */
  source: "canonical" | "flashblocks";
}

/**
 * Resolves with the first source that yields a receipt; rejects only when every source rejects
 * (with the canonical error, so callers keep today's error handling). Losers are aborted when they
 * support it; a loser's later rejection is swallowed.
 */
export function raceReceipts(
  canonical: () => Promise<{ ok: boolean }>,
  fast: ((signal: AbortSignal) => Promise<{ ok: boolean }>) | undefined,
): Promise<RaceReceipt> {
  if (!fast) return canonical().then((r) => ({ ok: r.ok, source: "canonical" as const }));
  const controller = new AbortController();
  return new Promise<RaceReceipt>((resolve, reject) => {
    let failures = 0;
    let canonicalError: unknown;
    let done = false;
    const fail = (e: unknown, isCanonical: boolean) => {
      if (isCanonical) canonicalError = e;
      if (++failures === 2 && !done) reject(canonicalError ?? e);
    };
    canonical().then(
      (r) => {
        if (done) return;
        done = true;
        controller.abort();
        resolve({ ok: r.ok, source: "canonical" });
      },
      (e) => fail(e, true),
    );
    fast(controller.signal).then(
      (r) => {
        if (done) return;
        done = true;
        resolve({ ok: r.ok, source: "flashblocks" });
      },
      (e) => fail(e, false),
    );
  });
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

/**
 * Polls `eth_getTransactionReceipt` on `rpcUrl` until a receipt appears, the signal aborts, or
 * `timeoutMs` passes (then rejects, leaving the canonical wait to decide). RPC errors are retried.
 */
export async function pollReceipt(
  rpcUrl: string,
  hash: string,
  opts: { signal?: AbortSignal; intervalMs?: number; timeoutMs?: number; fetchFn?: FetchLike } = {},
): Promise<{ ok: boolean }> {
  const interval = opts.intervalMs ?? 250;
  const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
  const fetchFn: FetchLike = opts.fetchFn ?? ((url, init) => fetch(url, init));
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [hash] });
  while (Date.now() < deadline) {
    if (opts.signal?.aborted) throw new Error("aborted");
    try {
      const res = await fetchFn(rpcUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: opts.signal });
      if (res.ok) {
        const json = (await res.json()) as { result?: { status?: string } | null };
        const status = json?.result?.status;
        if (status === "0x1" || status === "0x0") return { ok: status === "0x1" };
      }
    } catch (e) {
      if (opts.signal?.aborted) throw e;
    }
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error("flashblocks receipt timeout");
}
