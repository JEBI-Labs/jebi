"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount, useConfig, useReadContract, useSendTransaction, useSwitchChain } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { CHAIN_ID, JEBI_PROOF_PASS_ADDRESS, PROOF_PASS_ABI, blockGate, type CallGetResponse, type ProofGate as Gate } from "@jebi/core";
import { isInsufficientFunds, isUserRejection } from "../../_lib/errors";
import { useMounted } from "../../_lib/hooks";
import { FAUCETS, shortAddress } from "../../_lib/site";
import { useWalletUI } from "../../_components/wallet";
import { Icon } from "../../_components/ui/Icon";
import type { ProofView } from "@/lib/kproof";

const POLL_MS = 3000;
type Request = { id: string; link: string };
type Phase = "idle" | "asking" | "saving" | ProofView["state"];

/** What the person reads when a request ended without a pass. */
const ENDED: Partial<Record<Phase, (gate: Gate) => string>> = {
  no: (g) => `The proof was not made: this card is only for people ${g.audience}.`,
  used: () => "You already proved this with another wallet. Each person can use one wallet for this card.",
  cancelled: () => "The request was cancelled in the KProof app.",
  expired: () => "The request ran out of time.",
  failed: () => "The proof could not be checked. Try again.",
};

/** The first gate among a card's steps. */
export const cardGate = (meta: CallGetResponse): Gate | undefined => meta.stages?.map((s) => blockGate(s.blockId)).find(Boolean);

const storeKey = (gate: Gate, account: string) => `jebi.proof.${gate.slug}.${account.toLowerCase()}`;
function stored(key: string): Request | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(key) ?? "null") as Request | null;
    return v && /^[0-9a-f]{32}$/.test(v.id) && v.link.startsWith("kproof://") ? v : null;
  } catch {
    return null;
  }
}
function store(key: string, v: Request | null) {
  try {
    if (v) sessionStorage.setItem(key, JSON.stringify(v));
    else sessionStorage.removeItem(key);
  } catch { /* private mode: only a reload loses the request */ }
}

/**
 * Under a card that asks who the runner is (kproof.ts BLOCK_GATES): prove it once with the KProof
 * app, save the pass to the connected wallet, then run the card as usual. docs/kproof.md.
 */
export function ProofGate({ meta }: { meta: CallGetResponse }) {
  const gate = cardGate(meta);
  const { address } = useAccount();
  // A new wallet starts over: its request, pass and errors are its own.
  return gate ? <GateFor key={address ?? "none"} gate={gate} account={address} /> : null;
}

function GateFor({ gate, account }: { gate: Gate; account: `0x${string}` | undefined }) {
  const { connectWallet, availability } = useWalletUI();
  const { chainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const config = useConfig();
  const mounted = useMounted();
  const passed = useReadContract({
    address: JEBI_PROOF_PASS_ADDRESS, abi: PROOF_PASS_ABI, functionName: "passed", chainId: CHAIN_ID,
    args: account ? [gate.id, account] : undefined, query: { enabled: !!account },
  });
  const [request, setRequest] = useState<Request | null>(() => (account && typeof window !== "undefined" ? stored(storeKey(gate, account)) : null));
  const [phase, setPhase] = useState<Phase>(request ? "waiting" : "idle");
  const [error, setError] = useState<React.ReactNode>(null);
  const ready = useRef<Extract<ProofView, { state: "ready" }> | null>(null);
  const isPassed = passed.data === true;

  const read = useCallback(async (id: string): Promise<ProofView | null> => {
    const res = await fetch(`/api/proofs/${id}`).catch(() => null);
    return res?.ok ? ((await res.json().catch(() => null)) as ProofView | null) : null;
  }, []);

  const watching = !!request && !isPassed && (phase === "waiting" || phase === "proving");
  useEffect(() => {
    if (!watching || !request) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      clearTimeout(timer);
      const view = await read(request.id);
      if (!live) return;
      if (view?.state === "ready") ready.current = view;
      if (view) setPhase(view.state); // no answer: keep waiting, the next look may get one
      timer = setTimeout(look, POLL_MS);
    };
    // Coming back from the KProof app: look at once.
    const seen = () => { if (document.visibilityState === "visible") void look(); };
    document.addEventListener("visibilitychange", seen);
    void look();
    return () => { live = false; clearTimeout(timer); document.removeEventListener("visibilitychange", seen); };
  }, [read, request, watching]);

  // A request that is over is not picked up again after a reload.
  const over = isPassed || phase in ENDED;
  useEffect(() => { if (over && account) store(storeKey(gate, account), null); }, [account, gate, over]);

  async function ask() {
    if (!account) return;
    setError(null);
    setPhase("asking");
    try {
      const res = await fetch("/api/proofs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gate: gate.slug, account }) });
      const body = (await res.json().catch(() => ({}))) as Partial<Request> & { error?: string };
      if (!res.ok || !body.id || !body.link) throw new Error(body.error ?? "The request could not be made. Try again.");
      const next = { id: body.id, link: body.link };
      store(storeKey(gate, account), next);
      ready.current = null;
      setRequest(next);
      setPhase("waiting");
    } catch (e) {
      setError(e instanceof TypeError ? "Could not reach JEBI. Check your connection." : (e as Error).message);
      setPhase("idle");
    }
  }

  async function save() {
    if (!request) return;
    setError(null);
    setPhase("saving");
    try {
      // Asked again: the signature in an answer runs out, and the person may have waited.
      const view = (await read(request.id)) ?? ready.current;
      if (view?.state !== "ready") {
        setPhase(view?.state ?? "failed");
        return;
      }
      if (chainId !== CHAIN_ID) await switchChainAsync({ chainId: CHAIN_ID });
      const hash = await sendTransactionAsync({ to: view.tx.to, data: view.tx.data, chainId: CHAIN_ID });
      const receipt = await waitForTransactionReceipt(config, { hash, chainId: CHAIN_ID });
      if (receipt.status !== "success") throw new Error("reverted");
      await passed.refetch();
    } catch (e) {
      if (!isUserRejection(e)) {
        setError(isInsufficientFunds(e)
          ? <>Saving the proof needs a little test ETH for gas. Get some from <a className="link" href={FAUCETS[0].url} target="_blank" rel="noopener noreferrer">{FAUCETS[0].name}</a>, then try again.</>
          : "The proof was not saved. Try again.");
      }
    }
    setPhase("ready");
  }

  if (!mounted) return <section className="cp-gate" data-testid="proof-gate" data-state="loading"><GateIntro gate={gate} /></section>;
  if (account && isPassed) {
    return (
      <section className="cp-gate" data-testid="proof-gate" data-state="passed" role="status">
        <p className="cp-gate-line"><Icon name="check" className="text-success" /> <span><strong>Age proven.</strong> You can run the card with {shortAddress(account)}.</span></p>
      </section>
    );
  }
  const state = !account ? "no-wallet" : phase;
  return (
    <section className="cp-gate" data-testid="proof-gate" data-state={state} aria-label="Prove your age">
      {(phase === "idle" || phase === "asking" || !account) && <GateIntro gate={gate} />}
      {!account && <button type="button" className="btn btn-quiet btn-block" onClick={() => void connectWallet()}>{availability === "open-in-app" ? "Open in a wallet app" : "Connect wallet to start"}</button>}
      {account && (phase === "idle" || phase === "asking") && (
        <button type="button" className="btn btn-light btn-block" onClick={ask} disabled={phase === "asking" || passed.isLoading} data-testid="proof-ask">
          {phase === "asking" && <span className="spinner" aria-hidden="true" />} Prove my age with KProof
        </button>
      )}
      {account && request && phase === "waiting" && <OpenApp link={request.link} account={account} />}
      {account && phase === "proving" && <p className="cp-gate-line" role="status"><span className="spinner" aria-hidden="true" /> <span>Your phone is making the proof. Keep the KProof app open.</span></p>}
      {account && (phase === "ready" || phase === "saving") && (
        <>
          <p className="cp-gate-line" role="status"><Icon name="check" className="text-success" /> <span><strong>Proof checked.</strong> Save it to {shortAddress(account)}, then get your ticket on the card above.</span></p>
          <button type="button" className="btn btn-light btn-block" onClick={save} disabled={phase === "saving"} data-testid="proof-save">
            {phase === "saving" && <span className="spinner" aria-hidden="true" />} {phase === "saving" ? "Confirm in your wallet…" : "Save my proof"}
          </button>
        </>
      )}
      {account && ENDED[phase] && (
        <>
          <p className="cp-gate-line" role="alert"><Icon name="info" /> <span>{ENDED[phase]!(gate)}</span></p>
          {phase !== "no" && phase !== "used" && <button type="button" className="btn btn-quiet btn-block" onClick={ask}>Try again</button>}
        </>
      )}
      {error && <p className="cp-gate-line" role="alert"><Icon name="warn" /> <span>{error}</span></p>}
    </section>
  );
}

function GateIntro({ gate }: { gate: Gate }) {
  return (
    <div>
      <h2 className="cp-gate-title">Adults only</h2>
      <p className="cp-gate-text">This card is for people {gate.audience}. Prove it with the KProof app and a Korean mobile ID. Your name and birth date stay on your phone.</p>
    </div>
  );
}

/** The request as a QR code (computer) or a button that opens the KProof app (phone). */
function OpenApp({ link, account }: { link: string; account: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const phone = typeof navigator !== "undefined" && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  const [showCode, setShowCode] = useState(!phone);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    if (!showCode) return;
    let live = true;
    import("qrcode")
      // Whole pixels per module, shown smaller (card-page.css): a phone camera needs the edges sharp.
      .then((q) => (live && canvas.current ? (q.default ?? q).toCanvas(canvas.current, link, { scale: 8, margin: 4, errorCorrectionLevel: "L" }) : undefined))
      .catch(() => live && setBroken(true));
    return () => { live = false; };
  }, [link, showCode]);
  return (
    <>
      <p className="cp-gate-text">
        {showCode ? "Scan this with your phone's camera to open the KProof app." : "Prove it in the KProof app, then come back to this page."} The app shows the wallet it is for: {shortAddress(account)}.
      </p>
      {phone && <a className="btn btn-light btn-block" href={link} data-testid="proof-open">Open the KProof app</a>}
      {showCode && !broken && <canvas ref={canvas} className="cp-gate-code" role="img" aria-label="Code that opens the request in the KProof app" data-testid="proof-code" />}
      {broken && <p className="cp-gate-line" role="alert"><Icon name="warn" /> <span>The code could not be shown. Reload the page.</span></p>}
      {phone && !showCode && <button type="button" className="btn btn-quiet btn-block" onClick={() => setShowCode(true)}>The app is on another phone</button>}
      <p className="cp-gate-line" role="status"><span className="spinner" aria-hidden="true" /> <span>Waiting for your proof…</span></p>
    </>
  );
}
