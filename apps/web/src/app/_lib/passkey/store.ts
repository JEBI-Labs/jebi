/**
 * What this browser remembers between visits: which passkey was used and its public key, and a run
 * whose result is not known yet. Nothing secret, and nothing that cannot be found again: clearing it
 * costs one more passkey prompt. Every value is checked when read.
 */
import type { Hex } from "viem";
import { parseKey, type PublicKey } from "./keys";

export interface SavedPasskey { credentialId: string; key: PublicKey }
/** `until`: when the sponsorship ends, unix seconds. After it, an unused nonce proves the run never happened. */
export interface PendingRun { hash: Hex; account: Hex; card: string; nonce: Hex; until: number }

export interface PasskeyStore {
  passkey(): SavedPasskey | null;
  savePasskey(p: SavedPasskey | null): void;
  pending(): PendingRun | null;
  savePending(p: PendingRun | null): void;
}

type KeyValue = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function passkeyStore(rpId: string, storage: () => KeyValue = () => window.localStorage): PasskeyStore {
  // Also kept in memory: with storage blocked (private mode) the page still works until it is closed.
  const memory = new Map<string, unknown>();
  const read = (k: string): Record<string, unknown> | null => {
    if (memory.has(k)) return memory.get(k) as Record<string, unknown> | null;
    try { return JSON.parse(storage().getItem(k) ?? "null"); } catch { return null; }
  };
  const write = (k: string, v: unknown) => {
    memory.set(k, v);
    try {
      if (v === null) storage().removeItem(k);
      else storage().setItem(k, JSON.stringify(v));
    } catch { /* memory only */ }
  };
  const PASSKEY = `jebi.passkey.${rpId}`;
  const PENDING = `jebi.passkey.run.${rpId}`;
  return {
    passkey() {
      const v = read(PASSKEY);
      const k = v?.key as { x?: unknown; y?: unknown } | undefined;
      const key = parseKey(k?.x, k?.y);
      return key && typeof v?.credentialId === "string" && /^[\w-]{1,1400}$/.test(v.credentialId) ? { credentialId: v.credentialId, key } : null;
    },
    savePasskey: (p) => write(PASSKEY, p),
    pending() {
      const v = read(PENDING);
      if (!v || typeof v.hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(v.hash) || typeof v.account !== "string" || !/^0x[0-9a-f]{40}$/i.test(v.account)
        || typeof v.nonce !== "string" || !/^0x[0-9a-f]{1,64}$/i.test(v.nonce) || !Number.isSafeInteger(v.until)) return null;
      return { hash: v.hash as Hex, account: v.account as Hex, card: String(v.card ?? ""), nonce: v.nonce as Hex, until: v.until as number };
    },
    savePending: (p) => write(PENDING, p),
  };
}
