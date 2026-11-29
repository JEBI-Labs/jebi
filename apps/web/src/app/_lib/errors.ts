/** Classifies wallet / RPC errors into the states the card UI explains. */

function chain(err: unknown): unknown[] {
  const out: unknown[] = [];
  let cur: unknown = err;
  for (let i = 0; cur && i < 8; i++) {
    out.push(cur);
    cur = (cur as { cause?: unknown }).cause;
  }
  return out;
}

function text(err: unknown): string {
  return chain(err)
    .map((e) => {
      const o = e as { message?: string; shortMessage?: string; details?: string; name?: string };
      return [o?.name, o?.shortMessage, o?.message, o?.details].filter(Boolean).join(" ");
    })
    .join(" ");
}

/** EIP-1193 4001 or a "user rejected" message anywhere in the cause chain. */
export function isUserRejection(err: unknown): boolean {
  if (chain(err).some((e) => (e as { code?: number })?.code === 4001)) return true;
  return /user rejected|user denied|UserRejectedRequestError|rejected the request/i.test(text(err));
}

export function isInsufficientFunds(err: unknown): boolean {
  return /insufficient funds|exceeds the balance|InsufficientFundsError|gas required exceeds/i.test(text(err));
}

export function isChainMismatch(err: unknown): boolean {
  return /ChainMismatchError|does not match the target chain|chain mismatch|unrecognized chain|SwitchChainError/i.test(text(err));
}

/** One short human sentence for an unexpected error. */
export function shortMessage(err: unknown): string {
  const first = chain(err)[0] as { shortMessage?: string; message?: string } | undefined;
  const msg = first?.shortMessage ?? first?.message ?? String(err);
  return msg.split("\n")[0].slice(0, 240);
}
