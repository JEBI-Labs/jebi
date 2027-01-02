"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount, useConfig, useReadContracts, useSendTransaction, useSwitchChain } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { CHAIN_ID, JEBI_PROOF_PASS_ADDRESS, PROOF_PASS_ABI, blockGates, type CallGetResponse, type ProofGate as Gate } from "@jebi/core";
import { isInsufficientFunds, isUserRejection } from "../../_lib/errors";
import { useMounted } from "../../_lib/hooks";
import { FAUCETS, shortAddress } from "../../_lib/site";
import { useWalletUI } from "../../_components/wallet";
import { Icon } from "../../_components/ui/Icon";
import type { ProofView } from "@/lib/kproof";

const POLL_MS = 3000;
type Request = { id: string; link: string };
type Phase = "idle" | "asking" | "saving" | ProofView["state"];

/** The panel's words. A gate for Korean cards speaks Korean (kproof.ts `lang`). */
const EN = {
  title: "Adults only",
  intro: (g: Gate) => `This card is for people ${g.audience}. Prove it with the KProof app and a Korean mobile ID. Your name and birth date stay on your phone.`,
  region: "Prove your age",
  connect: "Connect wallet to start", openInApp: "Open in a wallet app",
  ask: (() => "Prove my age with KProof") as (g: Gate) => string,
  proving: "Your phone is making the proof. Keep the KProof app open.",
  checked: "Proof checked.", saveTo: (w: string) => `Save it to ${w}, then get your ticket on the card above.`,
  save: "Save my proof", saving: "Confirm in your wallet…",
  passed: "Age proven.", run: (w: string) => `You can run the card with ${w}.`,
  again: "Try again",
  scan: "Scan this with your phone's camera to open the KProof app.", onPhone: "Prove it in the KProof app, then come back to this page.",
  shows: (w: string) => `The app shows the wallet it is for: ${w}.`,
  open: "Open the KProof app", otherPhone: "The app is on another phone", codeLabel: "Code that opens the request in the KProof app",
  noCode: "The code could not be shown. Reload the page.", waiting: "Waiting for your proof…",
  noGas: "Saving the proof needs a little test ETH for gas. Get some, then try again:", notSaved: "The proof was not saved. Try again.",
  noRequest: "The request could not be made. Try again.", offline: "Could not reach JEBI. Check your connection.",
  /** Why a request ended without a pass. */
  ended: {
    no: (g: Gate) => `The proof was not made: this card is only for people ${g.audience}.`,
    used: () => "You already proved this with another wallet. Each person can use one wallet for this card.",
    cancelled: () => "The request was cancelled in the KProof app.",
    expired: () => "The request ran out of time.",
    failed: () => "The proof could not be checked. Try again.",
  } as Partial<Record<Phase, (gate: Gate) => string>>,
};
const what = (g: Gate) => (g.regions ? "거주지" : g.slug === "korean-id" ? "한국 신분증" : "나이");
const KO: typeof EN = {
  title: "참여 조건 확인",
  intro: (g) => `${g.audience} 분만 참여할 수 있습니다. KProof 앱과 모바일 신분증으로 증명해 주세요. 이름, 생년월일, 주소는 휴대폰 밖으로 나가지 않습니다.`,
  region: "참여 조건 확인",
  connect: "지갑 연결하고 시작하기", openInApp: "지갑 앱에서 열기",
  ask: (g) => `KProof로 ${what(g)} 증명하기`,
  proving: "휴대폰에서 증명을 만들고 있습니다. KProof 앱을 닫지 마세요.",
  checked: "증명을 확인했습니다.", saveTo: (w) => `지갑 ${w}에 저장하면 됩니다.`,
  save: "증명 저장하기", saving: "지갑에서 확인해 주세요…",
  passed: "조건을 모두 확인했습니다.", run: (w) => `${w} 지갑으로 위 카드를 실행하세요.`,
  again: "다시 시도",
  scan: "휴대폰 카메라로 찍으면 KProof 앱이 열립니다.", onPhone: "KProof 앱에서 증명한 뒤 이 페이지로 돌아오세요.",
  shows: (w) => `앱에 표시된 지갑이 ${w}인지 확인하세요.`,
  open: "KProof 앱 열기", otherPhone: "다른 휴대폰에 앱이 있어요", codeLabel: "KProof 앱에서 요청을 여는 코드",
  noCode: "코드를 표시하지 못했습니다. 페이지를 새로고침해 주세요.", waiting: "증명을 기다리는 중…",
  noGas: "증명을 저장하려면 가스비로 쓸 테스트 ETH가 조금 필요합니다. 받은 뒤 다시 시도해 주세요:", notSaved: "증명을 저장하지 못했습니다. 다시 시도해 주세요.",
  noRequest: "요청을 만들지 못했습니다. 다시 시도해 주세요.", offline: "JEBI에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.",
  ended: {
    no: (g) => `증명되지 않았습니다. ${g.audience} 분만 참여할 수 있습니다.`,
    used: () => "이미 다른 지갑으로 증명하셨습니다. 한 사람이 지갑 하나만 쓸 수 있습니다.",
    cancelled: () => "KProof 앱에서 요청이 취소되었습니다.",
    expired: () => "요청 시간이 지났습니다.",
    failed: () => "증명을 확인하지 못했습니다. 다시 시도해 주세요.",
  },
};
const words = (gate: Gate) => (gate.lang === "ko" ? KO : EN);

/** Every gate of a card's steps, each once. */
export const cardGates = (meta: CallGetResponse): Gate[] => [...new Set(meta.stages?.flatMap((s) => blockGates(s.blockId)) ?? [])];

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
 * Under a card that asks who the runner is (kproof.ts BLOCK_GATES): prove each condition once with
 * the KProof app, save the passes to the connected wallet, then run the card as usual. docs/kproof.md.
 */
export function ProofGate({ meta }: { meta: CallGetResponse }) {
  const gates = cardGates(meta);
  const { address } = useAccount();
  const mounted = useMounted();
  const passes = useReadContracts({
    contracts: gates.map((g) => ({ address: JEBI_PROOF_PASS_ADDRESS, abi: PROOF_PASS_ABI, functionName: "passed", chainId: CHAIN_ID, args: [g.id, address!] }) as const),
    query: { enabled: !!address && gates.length > 0 },
  });
  if (!gates.length) return null;
  const at = address ? gates.findIndex((_, i) => passes.data?.[i]?.result !== true) : 0;
  if (at === -1) {
    const t = words(gates[0]);
    return (
      <section className="cp-gate" data-testid="proof-gate" data-state="passed" role="status">
        <p className="cp-gate-line"><Icon name="check" className="text-success" /> <span><strong>{t.passed}</strong> {t.run(shortAddress(address!))}</span></p>
      </section>
    );
  }
  const gate = gates[at];
  const step = gates.length > 1 ? `${at + 1}/${gates.length}` : undefined;
  if (!mounted) return <section className="cp-gate" data-testid="proof-gate" data-state="loading"><GateIntro gate={gate} step={step} /></section>;
  // A new wallet or the next condition starts over: its request, pass and errors are its own.
  return <GateFor key={`${address ?? "none"} ${gate.slug}`} gate={gate} account={address} step={step} loading={passes.isLoading} refetch={passes.refetch} />;
}

function GateFor({ gate, account, step, loading, refetch }: { gate: Gate; account: `0x${string}` | undefined; step?: string; loading: boolean; refetch: () => Promise<unknown> }) {
  const t = words(gate);
  const { connectWallet, availability } = useWalletUI();
  const { chainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const config = useConfig();
  const [request, setRequest] = useState<Request | null>(() => (account && typeof window !== "undefined" ? stored(storeKey(gate, account)) : null));
  const [phase, setPhase] = useState<Phase>(request ? "waiting" : "idle");
  const [error, setError] = useState<React.ReactNode>(null);
  const ready = useRef<Extract<ProofView, { state: "ready" }> | null>(null);

  const read = useCallback(async (id: string): Promise<ProofView | null> => {
    const res = await fetch(`/api/proofs/${id}`).catch(() => null);
    return res?.ok ? ((await res.json().catch(() => null)) as ProofView | null) : null;
  }, []);

  const watching = !!request && (phase === "waiting" || phase === "proving");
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
  const over = phase in t.ended;
  useEffect(() => { if (over && account) store(storeKey(gate, account), null); }, [account, gate, over]);

  async function ask() {
    if (!account) return;
    setError(null);
    setPhase("asking");
    try {
      const res = await fetch("/api/proofs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gate: gate.slug, account }) });
      const body = (await res.json().catch(() => ({}))) as Partial<Request> & { error?: string };
      if (!res.ok || !body.id || !body.link) throw new Error(body.error ?? t.noRequest);
      const next = { id: body.id, link: body.link };
      store(storeKey(gate, account), next);
      ready.current = null;
      setRequest(next);
      setPhase("waiting");
    } catch (e) {
      setError(e instanceof TypeError ? t.offline : (e as Error).message);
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
      store(storeKey(gate, account!), null);
      await refetch(); // the parent shows the next condition, or that all are met
    } catch (e) {
      if (!isUserRejection(e)) {
        setError(isInsufficientFunds(e)
          ? <>{t.noGas} <a className="link" href={FAUCETS[0].url} target="_blank" rel="noopener noreferrer">{FAUCETS[0].name}</a></>
          : t.notSaved);
      }
    }
    setPhase("ready");
  }

  const state = !account ? "no-wallet" : phase;
  return (
    <section className="cp-gate" data-testid="proof-gate" data-state={state} aria-label={t.region}>
      {(phase === "idle" || phase === "asking" || !account) && <GateIntro gate={gate} step={step} />}
      {!account && <button type="button" className="btn btn-quiet btn-block" onClick={() => void connectWallet()}>{availability === "open-in-app" ? t.openInApp : t.connect}</button>}
      {account && (phase === "idle" || phase === "asking") && (
        <button type="button" className="btn btn-light btn-block" onClick={ask} disabled={phase === "asking" || loading} aria-busy={phase === "asking"} data-testid="proof-ask">
          {phase === "asking" && <span className="spinner" aria-hidden="true" />} {t.ask(gate)}
        </button>
      )}
      {account && request && phase === "waiting" && <OpenApp gate={gate} link={request.link} account={account} />}
      {account && phase === "proving" && <p className="cp-gate-line" role="status"><span className="spinner" aria-hidden="true" /> <span>{t.proving}</span></p>}
      {account && (phase === "ready" || phase === "saving") && (
        <>
          <p className="cp-gate-line" role="status"><Icon name="check" className="text-success" /> <span><strong>{t.checked}</strong> {t.saveTo(shortAddress(account))}</span></p>
          <button type="button" className="btn btn-light btn-block" onClick={save} disabled={phase === "saving"} aria-busy={phase === "saving"} data-testid="proof-save">
            {phase === "saving" && <span className="spinner" aria-hidden="true" />} {phase === "saving" ? t.saving : t.save}
          </button>
        </>
      )}
      {account && t.ended[phase] && (
        <>
          <p className="cp-gate-line" role="alert"><Icon name="info" /> <span>{t.ended[phase]!(gate)}</span></p>
          {phase !== "no" && phase !== "used" && <button type="button" className="btn btn-quiet btn-block" onClick={ask}>{t.again}</button>}
        </>
      )}
      {error && <p className="cp-gate-line" role="alert"><Icon name="warn" /> <span>{error}</span></p>}
    </section>
  );
}

function GateIntro({ gate, step }: { gate: Gate; step?: string }) {
  const t = words(gate);
  return (
    <div>
      <h2 className="cp-gate-title">{t.title}{step && <span className="cp-gate-step">{step}</span>}</h2>
      <p className="cp-gate-text">{t.intro(gate)}</p>
    </div>
  );
}

/** The request as a QR code (computer) or a button that opens the KProof app (phone). */
function OpenApp({ gate, link, account }: { gate: Gate; link: string; account: string }) {
  const t = words(gate);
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
        {showCode ? t.scan : t.onPhone} {t.shows(shortAddress(account))}
      </p>
      {phone && <a className="btn btn-light btn-block" href={link} data-testid="proof-open">{t.open}</a>}
      {showCode && !broken && <canvas ref={canvas} className="cp-gate-code" role="img" aria-label={t.codeLabel} data-testid="proof-code" />}
      {broken && <p className="cp-gate-line" role="alert"><Icon name="warn" /> <span>{t.noCode}</span></p>}
      {phone && !showCode && <button type="button" className="btn btn-quiet btn-block" onClick={() => setShowCode(true)}>{t.otherPhone}</button>}
      <p className="cp-gate-line" role="status"><span className="spinner" aria-hidden="true" /> <span>{t.waiting}</span></p>
    </>
  );
}
