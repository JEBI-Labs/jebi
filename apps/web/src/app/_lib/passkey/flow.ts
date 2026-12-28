/**
 * Running a card with a passkey, step by step, without React: the sheet draws `state` and calls these
 * functions. The rules it keeps:
 *  - the account's key is known (and saved here) before anything is signed for sending;
 *  - the passkey signs only a hash this browser computed for the call on screen (operation.ts);
 *  - the run is written down before it is sent, and is never sent a second time. Until its result is
 *    known, the only thing on offer is to check again.
 */
import { encodePasskeySignature, type CallGetResponse, type RpcUserOperation } from "@jebi/core";
import { bytesToHex, type Hex } from "viem";
import { isCancelled, type PasskeyDevice } from "./device";
import { checkAssertionContext, commonKey, PasskeyMismatch, possibleKeys, signatureParts, signedBy, type PublicKey } from "./keys";
import { accountOf, cardCall, checkedHash, draftOperation, dummySignature, sponsoredUntil, UnsafeOperation, withGas, type CardCall } from "./operation";
import { isLimit, serviceMessage, ServiceError, type SponsorService } from "./service";
import type { PasskeyStore, PendingRun, SavedPasskey } from "./store";

export type PasskeyState =
  | { at: "checking" }
  /** Passkey runs cannot be offered right now. */
  | { at: "paused"; message: string }
  | { at: "start"; note?: string }
  /** One more confirmation tells which of two possible keys is the passkey's. */
  | { at: "again"; note?: string }
  | { at: "review"; account: Hex; isNew: boolean; note?: string }
  | { at: "working"; step: "create" | "find" | "prepare" | "sign" | "send"; account?: Hex }
  | { at: "limit"; account: Hex; message: string }
  /** `other`: the run was started on another card. */
  | { at: "waiting"; account: Hex; other: boolean }
  /** `over`: the account has moved on, so the old run can no longer happen; it may have happened. */
  | { at: "unknown"; account: Hex; other: boolean; over: boolean }
  | { at: "done"; account: Hex; txHash: Hex; opHash: Hex; other: boolean }
  | { at: "failed"; account: Hex; message: string; txHash?: Hex };

export interface ChainReads {
  deployed(account: Hex): Promise<boolean>;
  nonce(account: Hex): Promise<bigint>;
  /** Timestamp of the latest block, unix seconds. */
  time(): Promise<number>;
}

export interface FlowDeps {
  meta: Pick<CallGetResponse, "stages" | "creator">;
  card: string;
  rpId: string;
  origin: string;
  device: PasskeyDevice;
  service: SponsorService;
  chain: ChainReads;
  store: PasskeyStore;
  /** This device's clock, unix seconds. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => Hex;
}

interface Draft { op: RpcUserOperation; call: CardCall; nonce: bigint; deployed: boolean; at: number }
interface Ready { op: RpcUserOperation; hash: Hex; until: number }

const DRAFT_SECONDS = 60;
/** A sponsorship must outlast the 60 s prompt. */
const READY_SECONDS = 75;
const POLL_MS = 2000;
const POLLS = 45;
/** After the sponsorship ends: clock and block drift before "it never ran" is concluded. */
const GRACE_SECONDS = 60;

const CANCELLED = "The passkey prompt was closed. Nothing was sent.";

export function createPasskeyFlow(deps: FlowDeps) {
  const { device, service, chain, store, meta, card } = deps;
  const local = deps.now ?? (() => Math.floor(Date.now() / 1000));
  /** Chain time minus this device's clock: a sponsorship lasts two minutes, device clocks may be further off. */
  let skew = 0;
  const now = () => local() + skew;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = deps.random ?? (() => bytesToHex(crypto.getRandomValues(new Uint8Array(32))));
  const step = { card, stage: 0 };

  let state: PasskeyState = { at: "checking" };
  const listeners = new Set<() => void>();
  /** Goes up when the sheet is opened or closed: work begun before then may no longer prompt or send. */
  let visit = 1;
  /** The visit whose action is running (0 = none). */
  let busy = 0;
  let polling = false;
  let closed = false;
  /** A result that arrived while the sheet was closed: shown when it opens again. */
  let unseen = false;
  /** Closing the sheet also closes the device's prompt. */
  let prompt = new AbortController();
  let saved: SavedPasskey | null = null;
  let draft: Draft | null = null;
  let ready: Ready | null = null;
  /** A passkey whose key is not known yet, and what its signatures allow so far. */
  let unresolved: { credentialId: string; keys: PublicKey[] | null } | null = null;

  const set = (s: PasskeyState) => { state = s; listeners.forEach((l) => l()); };
  const fresh = (v: number) => v === visit;

  /** One user action at a time; what it throws becomes a readable state. */
  async function act(run: (v: number) => Promise<void>, back: (note: string) => PasskeyState) {
    const v = visit;
    if (busy === v) return;
    busy = v;
    try {
      await run(v);
    } catch (e) {
      if (!fresh(v)) return;
      if (isCancelled(e)) set(back(CANCELLED));
      else if (e instanceof PasskeyMismatch) set(back(`This did not work: ${e.message}. Nothing was sent.`));
      else if ((e as { name?: string })?.name === "NotSupportedError") set(back("This device cannot make the kind of passkey the account needs. Nothing was sent."));
      else if (e instanceof UnsafeOperation) set({ at: "paused", message: "The prepared run did not match this card, so nothing was signed. Try again later." });
      else set({ at: "paused", message: serviceMessage(e) });
    } finally {
      if (busy === v) busy = 0;
    }
  }

  async function prepare(key: PublicKey): Promise<Draft> {
    const account = accountOf(key);
    const call = cardCall(meta, account);
    if (!call) throw new UnsafeOperation("not a card a passkey account can run");
    const [deployed, nonce, fees, time] = await Promise.all([chain.deployed(account), chain.nonce(account), service.fees(), chain.time()]);
    skew = time - local();
    const base = draftOperation({ key, call, nonce, deployed, fees });
    const stub = await service.stub(base, step);
    const gas = await service.estimate({ ...base, ...stub, signature: dummySignature(deps.rpId, deps.origin) });
    return { op: withGas(base, gas), call, nonce, deployed, at: now() };
  }

  /** Prepares the run, then shows it. */
  async function review(p: SavedPasskey, v: number, note?: string) {
    set({ at: "working", step: "prepare", account: accountOf(p.key) });
    draft = null; ready = null; saved = p;
    draft = await prepare(p.key);
    if (fresh(v)) set({ at: "review", account: accountOf(p.key), isNew: !draft.deployed, note });
  }

  async function known(p: SavedPasskey, v: number) {
    // Before anything else, and even if the sheet was closed meanwhile.
    store.savePasskey(p);
    unresolved = null;
    if (fresh(v)) await review(p, v);
  }

  async function resolve(a: { credentialId: string; keys: PublicKey[] }, v: number) {
    const earlier = unresolved?.credentialId === a.credentialId ? unresolved.keys : null;
    if (earlier) {
      const key = commonKey(earlier, a.keys);
      if (!key) throw new PasskeyMismatch("the two confirmations came from different passkeys");
      return known({ credentialId: a.credentialId, key }, v);
    }
    // Only the holder of a key can make its account (the factory runs inside a signed operation), so
    // a candidate with an account on chain is the passkey's key.
    const used = await Promise.all(a.keys.map((k) => chain.deployed(accountOf(k)))).catch(() => []);
    const hits = a.keys.filter((_, i) => used[i]);
    if (hits.length === 1) return known({ credentialId: a.credentialId, key: hits[0] }, v);
    unresolved = a;
    if (fresh(v)) set({ at: "again" });
  }

  async function confirmForKeys(credentialId: string | undefined, v: number) {
    set({ at: "working", step: "find" });
    const challenge = random();
    const a = await device.confirm(challenge, credentialId, prompt.signal);
    checkAssertionContext(a, { challenge, rpId: deps.rpId, origin: deps.origin });
    if (credentialId && a.credentialId !== credentialId) throw new PasskeyMismatch("another passkey answered");
    const keys = possibleKeys(a);
    if (!keys.length) throw new PasskeyMismatch("this passkey is of a kind the account cannot use");
    await resolve({ credentialId: a.credentialId, keys }, v);
  }

  const isOther = (p: PendingRun) => p.card !== card;

  /** One look at a sent run. True when there is nothing left to wait for. */
  async function check(p: PendingRun): Promise<boolean> {
    const other = isOther(p);
    const s = await service.status(p.hash).catch(() => ({ state: "unknown" as const }));
    if (s.state === "sealed") {
      store.savePending(null);
      set(s.success ? { at: "done", account: p.account, txHash: s.transactionHash, opHash: p.hash, other }
        : { at: "failed", account: p.account, txHash: s.transactionHash, message: "The call failed on chain. It cost you nothing." });
      return true;
    }
    let never = s.state === "expired" || s.state === "refused";
    if (s.state === "unknown") {
      // The server cannot tell (or cannot be reached): the chain can, once the sponsorship is over.
      try {
        if ((await chain.time()) > p.until + GRACE_SECONDS) {
          if ((await chain.nonce(p.account)) !== BigInt(p.nonce)) { set({ at: "unknown", account: p.account, other, over: true }); return true; }
          never = true;
        }
      } catch { /* ask again */ }
    }
    if (!never) return false;
    store.savePending(null);
    set({ at: "failed", account: p.account, message: "The run did not go through and can no longer happen. It cost you nothing." });
    return true;
  }

  async function follow(p: PendingRun, polls = POLLS) {
    if (polling) return;
    polling = true;
    try {
      set({ at: "waiting", account: p.account, other: isOther(p) });
      for (let i = 0; i < polls; i++) {
        if (await check(p)) return;
        await sleep(POLL_MS);
      }
      set({ at: "unknown", account: p.account, other: isOther(p), over: false });
    } finally {
      polling = false;
      unseen = closed;
    }
  }

  const flow = {
    get state() { return state; },
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },

    /** Opens the sheet, or starts over after a result. */
    async open() {
      closed = false;
      if (polling || unseen) { unseen = false; return; }
      visit++;
      prompt.abort();
      prompt = new AbortController();
      const pending = store.pending();
      if (pending) return follow(pending);
      set({ at: "checking" });
      await act(async (v) => {
        if (!(await service.available())) { if (fresh(v)) set({ at: "paused", message: "Passkey runs are switched off right now." }); return; }
        const p = store.passkey();
        if (p) return review(p, v);
        // Before asking anyone to make a passkey: would JEBI pay for a new account on this card?
        const { p256 } = await import("@noble/curves/p256");
        const pub = p256.getPublicKey(p256.utils.randomPrivateKey(), false);
        await probe({ x: bytesToHex(pub.slice(1, 33)), y: bytesToHex(pub.slice(33)) });
        if (fresh(v)) set({ at: "start" });
      }, (note) => ({ at: "start", note }));
    },

    /** The sheet was closed: nothing may prompt or send any more. A run already sent is still followed. */
    close() { closed = true; visit++; prompt.abort(); },

    create: () => act(async (v) => {
      set({ at: "working", step: "create" });
      const made = await device.create(prompt.signal);
      if (made.key) return known({ credentialId: made.credentialId, key: made.key }, v);
      unresolved = { credentialId: made.credentialId, keys: null };
      if (fresh(v)) set({ at: "again" });
    }, (note) => ({ at: "start", note })),

    find: () => act((v) => { unresolved = null; return confirmForKeys(undefined, v); }, (note) => ({ at: "start", note: note === CANCELLED ? "No passkey was used. If you have none for JEBI yet, create one." : note })),

    again: () => act((v) => confirmForKeys(unresolved?.credentialId, v), (note) => (unresolved ? { at: "again", note } : { at: "start", note })),

    /** Another passkey, or a new one. The current one stays saved until another is ready. */
    switchPasskey() { if (busy !== visit) set({ at: "start" }); },

    run: () => act(async (v) => {
      const p = saved;
      if (!p) return;
      const account = accountOf(p.key);
      set({ at: "working", step: "prepare", account });
      if (!ready || ready.until - now() < READY_SECONDS) {
        ready = null;
        if (!draft || now() - draft.at > DRAFT_SECONDS) draft = await prepare(p.key);
        const d = draft;
        try {
          const op = { ...d.op, ...(await service.sponsor(d.op, step)) };
          ready = { op, hash: checkedHash(op, { key: p.key, call: d.call, nonce: d.nonce, deployed: d.deployed }, now()), until: sponsoredUntil(op) };
        } catch (e) {
          draft = null;
          if (!isLimit(e)) throw e;
          if (fresh(v)) set({ at: "limit", account, message: serviceMessage(e) });
          return;
        }
      }
      if (!fresh(v)) return;
      set({ at: "working", step: "sign", account });
      const { op, hash, until } = ready;
      const a = await device.confirm(hash, p.credentialId, prompt.signal);
      if (!fresh(v)) return;
      checkAssertionContext(a, { challenge: hash, rpId: deps.rpId, origin: deps.origin });
      if (a.credentialId !== p.credentialId || !signedBy(a, p.key)) {
        // What this browser saved is wrong: forget it. The passkey itself still leads to its account.
        store.savePasskey(null);
        saved = null;
        set({ at: "start", note: "This passkey does not match the account saved here. Nothing was sent. Use the passkey again to find its account." });
        return;
      }
      if (now() >= until - 5) {
        ready = null;
        set({ at: "review", account, isNew: !draft?.deployed, note: "That took too long, so nothing was sent. Run it again." });
        return;
      }
      const signed = { ...op, signature: encodePasskeySignature({ authenticatorData: bytesToHex(a.authenticatorData), clientDataJSON: a.clientDataJSON, ...signatureParts(a) }) };
      const pending: PendingRun = { hash, account, card, nonce: op.nonce, until };
      store.savePending(pending);
      ready = null; draft = null;
      set({ at: "working", step: "send", account });
      try {
        await service.send(signed);
      } catch (e) {
        // A clear "no" only counts when the server has no such run either.
        if (e instanceof ServiceError) {
          const s = await service.status(hash).catch(() => null);
          if (s && (s.state === "unknown" || s.state === "refused" || s.state === "expired")) {
            store.savePending(null);
            set({ at: "failed", account, message: "JEBI could not send this run. It cost you nothing." });
            return;
          }
        }
        // Otherwise it may be on its way: find out, never send again.
      }
      void follow(pending);
    }, (note) => ({ at: "review", account: accountOf(saved!.key), isNew: !draft?.deployed, note })),

    /** The user asks again about a run whose result is not known. */
    async recheck() {
      const pending = store.pending();
      if (pending) await follow(pending, 5);
      else await flow.open();
    },

    /** Only once the old run can no longer happen (`over`): forget it and go on. */
    async dismiss() {
      if (state.at !== "unknown" || !state.over) return;
      store.savePending(null);
      await flow.open();
    },
  };

  async function probe(key: PublicKey) {
    const account = accountOf(key);
    const call = cardCall(meta, account);
    if (!call) throw new UnsafeOperation("not a card a passkey account can run");
    await service.stub(draftOperation({ key, call, nonce: 0n, deployed: false, fees: await service.fees() }), step);
  }

  return flow;
}

export type PasskeyFlow = ReturnType<typeof createPasskeyFlow>;
