"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAccount, useConfig, useSendTransaction, useSignTypedData, useSwitchChain } from "wagmi";
import { getBalance, getPublicClient, waitForTransactionReceipt } from "wagmi/actions";
import type { BakState } from "@jebi/ui";
import { CHAIN_ID, runStepSends, skippableBridge, sendFailureMessage, type CallGetResponse, type LinkedCall, type RpcRead, type TxPayload } from "@jebi/core";
import { isChainMismatch, isInsufficientFunds, isUserRejection, shortMessage } from "../_lib/errors";
import { batchGroup, callsId, claimBody, flattenCalls, isBatchUnavailable, paymasterServiceFor, readCallsStatus, sendCallsRequest, supportsAtomicBatch } from "../_lib/batch";
import { useWalletProvider, useWalletUI } from "./wallet";
import { flashblocksRpc, pollReceipt, raceReceipts } from "../_lib/flashblocks";
import { eligibilityUrl, sponsoredRequest, type EligibilityAnswer } from "../_lib/sponsor-client";

/** NEXT_PUBLIC_FLASHBLOCKS_RPC: when set, a GIWA receipt from Flashblocks also counts as confirmed (UI only). */
const FLASHBLOCKS_RPC = flashblocksRpc();

/** Guidance shown inside the card for a state the user has to act on. */
export type RunnerHelp =
  | { kind: "wrong-network"; chainId: number }
  | { kind: "insufficient-funds"; chainId: number; afterBridge: boolean }
  | { kind: "rpc"; message: string }
  | null;

export interface PointsClaim {
  status: "pending" | "credited" | "already" | "failed" | "link-required" | "before-link";
  points?: number;
}

/** Fill `{param}` placeholders in a call href with the collected form values. */
function fillHref(href: string, values: Record<string, string>): string {
  return href.replace(/\{(\w+)\}/g, (_m, name: string) => encodeURIComponent(values[name] ?? ""));
}

/**
 * Calls the API on this site's origin. Card hrefs are absolute (built from NEXT_PUBLIC_BASE_URL)
 * so the extension can use them on x.com; on the site itself a misconfigured base URL must not
 * send requests to another host.
 */
function sameOrigin(href: string): string {
  try {
    const url = new URL(href, window.location.origin);
    if (url.pathname.startsWith("/api/")) return `${window.location.origin}${url.pathname}${url.search}`;
    return url.toString();
  } catch {
    return href;
  }
}

function shortIdOf(href: string): string | undefined {
  try {
    return new URL(href, "http://x").pathname.split("/").pop();
  } catch {
    return undefined;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** wallet_getCapabilities answers, per wallet + account + chain. */
const CAPABILITIES = new Map<string, boolean>();
/** Paymaster URL to pass in wallet_sendCalls, per the same key (NEXT_PUBLIC_PAYMASTER_SERVICE_URL + wallet support). */
const PAYMASTER_SERVICE = new Map<string, string | undefined>();
const PAYMASTER_SERVICE_URL = process.env.NEXT_PUBLIC_PAYMASTER_SERVICE_URL;

/**
 * Runs a card: connect → switch to the stage's chain → approvals → transaction → receipt →
 * claim MOI points → advance to the next stage. One instance per rendered card.
 */
export function useCardRunner(initialMeta: CallGetResponse) {
  const [meta, setMeta] = useState(initialMeta);
  const [state, setState] = useState<BakState>({ phase: "idle" });
  const [help, setHelp] = useState<RunnerHelp>(null);
  const [nextHref, setNextHref] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const [claim, setClaim] = useState<PointsClaim | null>(null);
  const [lastTx, setLastTx] = useState<{ hash: string; chainId: number } | null>(null);
  /** Chain id of the stage before this one, when it differs (bridged funds in flight). */
  const [arrivingFrom, setArrivingFrom] = useState<number | null>(null);
  /** Stages skipped in this run (a bridge the wallet did not need). */
  const [skipped, setSkipped] = useState<number[]>([]);
  /** The server's plain-words review of what the wallet is about to ask (approvals, spender, call). */
  const [review, setReview] = useState<string | null>(null);
  const busy = useRef(false);
  /** The step-by-step path, reachable from the batch path's fallback. */
  const runSingle = useRef<((call: LinkedCall, values: Record<string, string>) => Promise<void>) | null>(null);

  const { address, isConnected, chainId, connector } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const { signTypedDataAsync } = useSignTypedData();
  const wagmiConfig = useConfig();
  const queryClient = useQueryClient();
  const { connectWallet } = useWalletUI();

  const stageChainId = meta.chainId ?? CHAIN_ID;
  const getProvider = useWalletProvider();

  // ---- sponsored gas (JEBI_RELAYER_KEY on the server) ------------------------------------
  // Only asked when the server marks the step `sponsorable`; any failure means "pay as usual".
  const [sponsor, setSponsor] = useState<EligibilityAnswer | null>(null);
  /** Set when sponsorship was refused or failed mid-run: the step then runs paid. */
  const [sponsorOff, setSponsorOff] = useState(false);
  const stageSponsorable = !!meta.stages?.[meta.stage ?? 0]?.sponsorable;
  const sponsorShortId = shortIdOf(meta.links.calls[0]?.href ?? "");
  useEffect(() => {
    setSponsor(null);
    if (!stageSponsorable || !address || !sponsorShortId || sponsorOff) return;
    let live = true;
    fetch(eligibilityUrl(sponsorShortId, meta.stage ?? 0, address))
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => live && setSponsor(b && typeof b.eligible === "boolean" ? (b as EligibilityAnswer) : null))
      .catch(() => live && setSponsor(null));
    return () => {
      live = false;
    };
  }, [address, meta.stage, sponsorOff, sponsorShortId, stageSponsorable]);
  const sponsored = !!sponsor?.eligible && !sponsorOff;

  // ---- one confirmation for a chain call (EIP-5792) ------------------------------------
  // Asked once per wallet, account and chain; any error means "not available".
  const [, setCapsVersion] = useState(0);
  /** Set when the wallet turned a batch down: the card stays step by step from then on. */
  const [batchOff, setBatchOff] = useState(false);
  const [batchNote, setBatchNote] = useState<string | null>(null);
  const [groupMetas, setGroupMetas] = useState<{ key: string; metas: CallGetResponse[] } | null>(null);
  const currentStage = meta.stage ?? 0;
  const group = batchGroup(meta.stages, currentStage);
  const groupKey = `${meta.links.calls[0]?.href ?? ""}|${group.join(",")}`;

  const capsKey = isConnected && address ? `${connector?.uid ?? ""}:${address.toLowerCase()}:${stageChainId}` : null;
  const canBatch = capsKey ? CAPABILITIES.get(capsKey) === true : false;
  useEffect(() => {
    if (!capsKey || !address || CAPABILITIES.has(capsKey)) return;
    let live = true;
    (async () => {
      let ok = false;
      try {
        const provider = await getProvider();
        const caps = await provider?.request({ method: "wallet_getCapabilities", params: [address, [`0x${stageChainId.toString(16)}`]] });
        ok = supportsAtomicBatch(caps, stageChainId);
        PAYMASTER_SERVICE.set(capsKey, paymasterServiceFor(caps, stageChainId, PAYMASTER_SERVICE_URL));
      } catch {
        ok = false;
      }
      CAPABILITIES.set(capsKey, ok);
      if (live) setCapsVersion((v) => v + 1);
    })();
    return () => {
      live = false;
    };
  }, [address, capsKey, getProvider, stageChainId]);

  // A batch collects every step's input up front, so it needs each batched stage's form.
  const wantsBatch = canBatch && !batchOff && group.length > 1 && state.phase === "idle";
  useEffect(() => {
    if (!wantsBatch || groupMetas?.key === groupKey) return;
    let live = true;
    (async () => {
      try {
        const first = meta.links.calls[0]?.href ?? "";
        const shortId = shortIdOf(first);
        const metas = await Promise.all(group.map(async (i) => {
          if (i === currentStage) return meta;
          const res = await fetch(`/api/calls/${shortId}?stage=${i}`, { headers: { Accept: "application/json" } });
          if (!res.ok) throw new Error("stage");
          return (await res.json()) as CallGetResponse;
        }));
        if (live) setGroupMetas({ key: groupKey, metas });
      } catch {
        if (live) setBatchOff(true); // cannot describe the batch: stay step by step
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsBatch, groupKey]);

  const batchMetas = wantsBatch && groupMetas?.key === groupKey ? groupMetas.metas : null;
  const batch = batchMetas
    ? {
        stages: group,
        walletName: connector?.name && connector.id !== "injected" ? connector.name : undefined,
        inputs: batchMetas.map((m, n) => ({
          stage: group[n],
          label: meta.stages?.[group[n]]?.label ?? `Step ${group[n] + 1}`,
          parameters: m.links.calls[0]?.parameters ?? [],
        })),
      }
    : undefined;

  const claimPoints = useCallback(
    // `stages`: the one stage of a multi-stage card, or every stage of a batch (one transaction).
    async (href: string, txHash: string, stages: number[] | undefined) => {
      const shortId = shortIdOf(href);
      setClaim({ status: "pending" });
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          const res = await fetch("/api/points/claim", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(claimBody(shortId, txHash, stages)),
          });
          // 409: the server's RPC has not seen the transaction (or its block) yet. 502/503: a
          // passing RPC failure. Both are worth another try; anything else is final.
          if (res.status === 409 || res.status === 502 || res.status === 503) {
            await sleep(2000 * (attempt + 1));
            continue;
          }
          const body = await res.json().catch(() => ({}));
          if (res.status === 403 || res.status === 422) {
            setClaim({ status: res.status === 403 ? "link-required" : "before-link" });
            return;
          }
          if (!res.ok) {
            setClaim({ status: "failed" });
            return;
          }
          const mine = (body.credited ?? []).filter(
            (c: { account: string }) => c.account?.toLowerCase() === address?.toLowerCase(),
          );
          const pts = mine.reduce((s: number, c: { points: number }) => s + c.points, 0);
          setClaim(body.alreadyClaimed ? { status: "already" } : { status: "credited", points: pts });
          void queryClient.invalidateQueries({ queryKey: ["points"] });
          void queryClient.invalidateQueries({ queryKey: ["cards"] });
          return;
        } catch {
          await sleep(1500);
        }
      }
      setClaim({ status: "failed" });
    },
    [address, queryClient],
  );

  /**
   * Signs and submits one sponsored step. Returns the relayed hash, an error from the server,
   * "cancelled" when the user declined the signature, or "fallback" when the wallet cannot sign.
   */
  const runSponsored = useCallback(
    async (shortId: string, stage: number, account: `0x${string}`, values: Record<string, string>):
      Promise<{ hash: string } | { error: string } | "cancelled" | "fallback"> => {
      let eligibility: EligibilityAnswer;
      try {
        const res = await fetch(eligibilityUrl(shortId, stage, account, values));
        eligibility = await res.json();
      } catch {
        return "fallback";
      }
      if (!eligibility?.eligible) return "fallback";
      const { typedData, body } = sponsoredRequest({ shortId, stage, account, eligibility, params: values, nowSeconds: Math.floor(Date.now() / 1000) });
      let signature: `0x${string}`;
      try {
        signature = await signTypedDataAsync(typedData);
      } catch (err) {
        if (isUserRejection(err)) return "cancelled";
        // Any other failure: the wallet cannot (or will not) sign typed data; run the step paid.
        return "fallback";
      }
      try {
        const res = await fetch("/api/sponsor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body(signature)) });
        const out = await res.json().catch(() => ({}));
        if (!res.ok || !out.txHash) return { error: out.error ?? `Sponsorship failed (${res.status}).` };
        return { hash: out.txHash as string };
      } catch {
        return { error: "Could not reach the JEBI server." };
      }
    },
    [signTypedDataAsync],
  );

  const onExecute = useCallback(
    async (call: LinkedCall, values: Record<string, string>) => {
      if (busy.current) return;
      busy.current = true;
      setHelp(null);
      try {
        // 1. Wallet. Connecting is its own step so the wallet never prompts twice in a row unasked.
        if (!isConnected || !address) {
          await connectWallet();
          setState({ phase: "idle" });
          return;
        }

        // 2. Network for this stage (GIWA Sepolia, or Ethereum Sepolia for an L1-side stage).
        if (chainId !== stageChainId) {
          try {
            await switchChainAsync({ chainId: stageChainId });
          } catch (err) {
            setState({ phase: "idle" });
            // A rejected switch resets silently; anything else gets the manual steps.
            if (!isUserRejection(err)) setHelp({ kind: "wrong-network", chainId: stageChainId });
            return;
          }
        }

        setState({ phase: "executing" });

        // 3a. Sponsored step: the wallet signs an EIP-712 message, the JEBI relayer sends and pays.
        const href = sameOrigin(fillHref(call.href, values));
        if (sponsored && sponsorShortId) {
          const stageIndex = meta.stage ?? 0;
          const outcome = await runSponsored(sponsorShortId, stageIndex, address, values);
          if (outcome === "cancelled") {
            setState({ phase: "idle" });
            return;
          }
          if (outcome && typeof outcome === "object") {
            if ("error" in outcome) {
              setSponsorOff(true);
              setState({ phase: "error", message: `${outcome.error} You can retry and pay the gas yourself.` });
              return;
            }
            setState({ phase: "pending", txHash: outcome.hash });
            setLastTx({ hash: outcome.hash, chainId: CHAIN_ID });
            const fast = FLASHBLOCKS_RPC ? (signal: AbortSignal) => pollReceipt(FLASHBLOCKS_RPC, outcome.hash, { signal }) : undefined;
            const receipt = await raceReceipts(
              async () => ({ ok: (await waitForTransactionReceipt(wagmiConfig, { hash: outcome.hash as `0x${string}`, chainId: CHAIN_ID })).status === "success" }),
              fast,
            );
            if (!receipt.ok) {
              setState({ phase: "error", message: "The sponsored transaction reverted on-chain. It cost you nothing." });
              return;
            }
            const multiStage = (meta.stages?.length ?? 1) > 1;
            void claimPoints(href, outcome.hash, multiStage ? [stageIndex] : undefined);
            const nextLink = (meta.stages?.length ?? 1) > stageIndex + 1 ? `${new URL(href).origin}/api/calls/${sponsorShortId}?stage=${stageIndex + 1}` : null;
            setNextHref(nextLink);
            setState({ phase: "success", txHash: outcome.hash, hasNext: !!nextLink });
            if (!nextLink) setFinished(true);
            return;
          }
          // outcome === "fallback": the wallet cannot sign typed data; run the step paid.
          setSponsorOff(true);
        }

        // 3. Ask the card server for the unsigned transaction(s).
        let body: { transaction?: TxPayload; next?: { href: string }; approvals?: TxPayload[]; error?: string; review?: { summary?: string } };
        try {
          const res = await fetch(href, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ account: address }),
          });
          body = await res.json();
          if (!res.ok || !body.transaction) {
            setState({ phase: "error", message: body?.error ?? `Request failed (${res.status})` });
            return;
          }
        } catch {
          setState({ phase: "error", message: "Could not reach the JEBI server. Check your connection and retry." });
          return;
        }
        const { transaction, next, approvals = [] } = body as { transaction: TxPayload; next?: { href: string }; approvals?: TxPayload[] };
        // Shown before the wallet opens: what is approved, how much, to whom, and what is called.
        setReview(typeof body.review?.summary === "string" ? body.review.summary : null);

        // 4. Balance check up front: an empty wallet is the most common first-run dead end.
        const txChainId = transaction.chainId ?? stageChainId;
        try {
          // Through the chosen wallet's provider when it is on the stage's chain; the public RPC otherwise.
          const provider = await getProvider();
          const walletChain = provider ? Number(await provider.request({ method: "eth_chainId" }).catch(() => 0)) : 0;
          const balance = provider && walletChain === txChainId
            ? BigInt((await provider.request({ method: "eth_getBalance", params: [address, "latest"] })) as string)
            : (await getBalance(wagmiConfig, { address, chainId: txChainId as 91342 })).value;
          const needed = [...approvals, transaction].reduce((s, t) => s + BigInt(t.value), 0n);
          if (balance === 0n || balance < needed) {
            setState({ phase: "idle" });
            setHelp({ kind: "insufficient-funds", chainId: txChainId, afterBridge: arrivingFrom !== null });
            return;
          }
        } catch {
          // A failed balance read is not fatal; the wallet will refuse an unaffordable tx itself.
        }

        // 5. ERC-20 approvals first (skipped when the allowance already covers them; each confirmed
        // and its allowance visible through our RPC), then the call with our own gas estimate.
        // A wallet that estimates against state it has not seen yet (a Flashblocks receipt is a
        // preconfirmation) falls back to a gas limit the GIWA RPC refuses: "gas limit too high".
        const readFor = (id: number): RpcRead => {
          const client = getPublicClient(wagmiConfig, { chainId: id as 91342 });
          if (!client) return async () => { throw new Error(`no RPC for chain ${id}`); };
          return (method, params) => client.request({ method: method as "eth_call", params: params as never });
        };
        const out = await runStepSends({
          account: address,
          readFor,
          send: async (tx, _kind, gas) => {
            const id = tx.chainId ?? stageChainId;
            const hash = await sendTransactionAsync({ to: tx.to, data: tx.data, value: BigInt(tx.value), chainId: id, ...(gas ? { gas } : {}) });
            setState({ phase: "pending", txHash: hash });
            setLastTx({ hash, chainId: id });
            return hash;
          },
          wait: async (hash, tx) => {
            const id = tx.chainId ?? stageChainId;
            // First receipt from the canonical RPC or (if configured, GIWA only) the Flashblocks RPC.
            const fast = FLASHBLOCKS_RPC && id === CHAIN_ID ? (signal: AbortSignal) => pollReceipt(FLASHBLOCKS_RPC, hash, { signal }) : undefined;
            const receipt = await raceReceipts(
              async () => ({ ok: (await waitForTransactionReceipt(wagmiConfig, { hash: hash as `0x${string}`, chainId: id as 91342 })).status === "success" }),
              fast,
            );
            return receipt.ok ? "success" : "reverted";
          },
        }, approvals, transaction, stageChainId);
        if (out.kind === "funds") {
          setState({ phase: "idle" });
          setHelp({ kind: "insufficient-funds", chainId: txChainId, afterBridge: arrivingFrom !== null });
          return;
        }
        if (out.kind === "would-revert") {
          setState({ phase: "error", message: out.message });
          return;
        }
        if (out.kind === "failed") {
          setState({
            phase: "error",
            message: out.which === "approval" ? "The token approval reverted on-chain." : "The transaction reverted on-chain. Nothing was charged except gas.",
          });
          return;
        }
        const { hash } = out;

        const multi = (meta.stages?.length ?? 1) > 1;
        void claimPoints(href, hash, multi ? [meta.stage ?? 0] : undefined);
        setNextHref(next?.href ?? null);
        setState({ phase: "success", txHash: hash, hasNext: !!next?.href });
        if (!next?.href) setFinished(true);
      } catch (err) {
        if (isUserRejection(err)) {
          setState({ phase: "idle" });
          return;
        }
        if (isInsufficientFunds(err)) {
          setState({ phase: "idle" });
          setHelp({ kind: "insufficient-funds", chainId: stageChainId, afterBridge: arrivingFrom !== null });
          return;
        }
        if (isChainMismatch(err)) {
          setState({ phase: "idle" });
          setHelp({ kind: "wrong-network", chainId: stageChainId });
          return;
        }
        const explained = sendFailureMessage(err);
        if (explained) {
          setState({ phase: "error", message: explained });
          return;
        }
        const message = shortMessage(err);
        setState({ phase: "error", message: "Something went wrong talking to the network." });
        setHelp({ kind: "rpc", message });
      } finally {
        busy.current = false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [address, arrivingFrom, chainId, claimPoints, connectWallet, getProvider, isConnected, meta.stage, meta.stages, sendTransactionAsync, stageChainId, switchChainAsync, wagmiConfig, sponsored, sponsorShortId],
  );
  useEffect(() => {
    runSingle.current = onExecute;
  }, [onExecute]);


  /**
   * Runs every batched stage in one confirmation: each stage's unsigned payload from the usual
   * POST endpoint, approvals + call flattened in order, sent with wallet_sendCalls (atomic), then
   * wallet_getCallsStatus until final. If the wallet turns the method down before anything is
   * submitted, the card falls back to one transaction at a time, starting with this stage.
   */
  const onExecuteBatch = useCallback(
    async (values: Record<number, Record<string, string>>) => {
      if (busy.current || !batchMetas || !address) return;
      const stagesInBatch = group;
      const steps = stagesInBatch.length;
      const firstCall = batchMetas[0].links.calls[0];
      let fellBack = false;
      let fallbackNote = "The steps could not be sent as one batch, so they run one at a time.";
      busy.current = true;
      setHelp(null);
      setBatchNote(null);
      try {
        if (chainId !== stageChainId) {
          try {
            await switchChainAsync({ chainId: stageChainId });
          } catch (err) {
            setState({ phase: "idle" });
            if (!isUserRejection(err)) setHelp({ kind: "wrong-network", chainId: stageChainId });
            return;
          }
        }
        setState({ phase: "executing", steps });

        // 1. The unsigned payload of every stage, from the same endpoint the single path uses.
        const payloads: { transaction: TxPayload; approvals?: TxPayload[]; next?: { href: string } }[] = [];
        let firstHref = "";
        for (let n = 0; n < steps; n++) {
          const call = batchMetas[n].links.calls[0];
          const href = sameOrigin(fillHref(call.href, values[stagesInBatch[n]] ?? {}));
          if (n === 0) firstHref = href;
          try {
            const res = await fetch(href, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account: address }) });
            const body = await res.json();
            if (!res.ok || !body.transaction) {
              setState({ phase: "error", message: `Step ${stagesInBatch[n] + 1}: ${body?.error ?? `request failed (${res.status})`}` });
              return;
            }
            payloads.push(body);
          } catch {
            setState({ phase: "error", message: "Could not reach the JEBI server. Check your connection and retry." });
            return;
          }
        }
        const calls = flattenCalls(payloads);
        const provider = await getProvider();
        if (!provider) throw Object.assign(new Error("wallet provider not available"), { code: 4200 });

        // 2. Balance, read through the chosen wallet.
        try {
          const raw = await provider.request({ method: "eth_getBalance", params: [address, "latest"] });
          const balance = BigInt(raw as string);
          const needed = calls.reduce((sum, c) => sum + BigInt(c.value), 0n);
          if (balance === 0n || balance < needed) {
            setState({ phase: "idle" });
            setHelp({ kind: "insufficient-funds", chainId: stageChainId, afterBridge: arrivingFrom !== null });
            return;
          }
        } catch {
          // Not fatal: the wallet refuses an unaffordable batch itself.
        }

        // 3. One confirmation.
        let id: string | undefined;
        try {
          id = callsId(await provider.request({ method: "wallet_sendCalls", params: [sendCallsRequest(address, stageChainId, calls, capsKey ? PAYMASTER_SERVICE.get(capsKey) : undefined)] }));
          if (!id) throw Object.assign(new Error("wallet_sendCalls returned no id: not supported"), { code: 4200 });
        } catch (err) {
          if (isUserRejection(err)) {
            setState({ phase: "idle" });
            return;
          }
          if (isInsufficientFunds(err)) {
            setState({ phase: "idle" });
            setHelp({ kind: "insufficient-funds", chainId: stageChainId, afterBridge: arrivingFrom !== null });
            return;
          }
          // Nothing was submitted: go on step by step, without asking the runner to start over.
          fallbackNote = isBatchUnavailable(err)
            ? "This wallet does not run steps in one confirmation, so they run one at a time."
            : "The wallet could not submit the steps as one batch, so they run one at a time.";
          fellBack = true;
          return;
        }

        // 4. Wait for the batch; the hash comes from its receipt.
        setState({ phase: "pending", txHash: "", steps });
        let hash = "";
        for (let tries = 0; ; tries++) {
          await sleep(tries < 5 ? 1000 : 2000);
          let outcome;
          try {
            outcome = readCallsStatus(await provider.request({ method: "wallet_getCallsStatus", params: [id] }));
          } catch {
            outcome = { state: "pending" as const };
          }
          if (outcome.state === "success") {
            hash = outcome.txHash;
            break;
          }
          if (outcome.state === "failed") {
            if (outcome.txHash) setLastTx({ hash: outcome.txHash, chainId: stageChainId });
            setState({ phase: "error", message: outcome.reason });
            return;
          }
          if (tries > 120) {
            setState({ phase: "error", message: "The wallet has not confirmed the batch yet. Check the wallet's activity before you retry." });
            return;
          }
        }
        setLastTx({ hash, chainId: stageChainId });
        const next = payloads[payloads.length - 1].next;
        void claimPoints(firstHref, hash, stagesInBatch);
        setNextHref(next?.href ?? null);
        setState({ phase: "success", txHash: hash, hasNext: !!next?.href, steps });
        if (!next?.href) setFinished(true);
      } catch (err) {
        if (isUserRejection(err)) {
          setState({ phase: "idle" });
          return;
        }
        fellBack = true;
      } finally {
        busy.current = false;
        if (fellBack) {
          setBatchOff(true);
          setBatchNote(fallbackNote);
          setState({ phase: "idle" });
          if (firstCall) void runSingle.current?.(firstCall, values[stagesInBatch[0]] ?? {});
        }
      }
    },
    [address, arrivingFrom, batchMetas, capsKey, chainId, claimPoints, getProvider, group, stageChainId, switchChainAsync],
  );

  /** Load the next stage of a chain call into the same card. */
  const onNext = useCallback(async () => {
    if (!nextHref) return;
    setState({ phase: "loading" });
    setHelp(null);
    try {
      const res = await fetch(sameOrigin(nextHref), { headers: { Accept: "application/json" } });
      const body = await res.json();
      if (!res.ok) {
        setState({ phase: "error", message: body?.error ?? "Could not load the next stage." });
        return;
      }
      const nextMeta = body as CallGetResponse;
      const prevChain = meta.chainId ?? CHAIN_ID;
      setArrivingFrom((nextMeta.chainId ?? CHAIN_ID) !== prevChain ? prevChain : null);
      setMeta(nextMeta);
      setReview(null);
      setNextHref(null);
      setClaim(null);
      setState({ phase: "idle" });
    } catch {
      setState({ phase: "error", message: "Could not load the next stage. Check your connection and retry." });
    }
  }, [meta.chainId, nextHref]);

  /** Skip a bridge step when the wallet already holds funds on the next stage's chain. */
  const skip = state.phase === "idle" ? skippableBridge(meta) : null;
  const onSkip = useCallback(async () => {
    const s = skippableBridge(meta);
    const shortId = shortIdOf(meta.links.calls[0]?.href ?? "");
    if (!s || !shortId || busy.current) return;
    setState({ phase: "loading" });
    setHelp(null);
    try {
      const res = await fetch(`/api/calls/${shortId}?stage=${s.next}`, { headers: { Accept: "application/json" } });
      const body = await res.json();
      if (!res.ok) {
        setState({ phase: "error", message: body?.error ?? "Could not load the next stage." });
        return;
      }
      setArrivingFrom(null); // nothing was bridged, so no funds are in flight
      setSkipped((prev) => [...prev, s.next - 1]);
      setMeta(body as CallGetResponse);
      setReview(null);
      setNextHref(null);
      setClaim(null);
      setState({ phase: "idle" });
    } catch {
      setState({ phase: "error", message: "Could not load the next stage. Check your connection and retry." });
    }
  }, [meta]);

  const onRetry = useCallback(() => {
    setHelp(null);
    // Retrying after a failed "next stage" load should retry the load, not re-run the stage.
    setState(nextHref ? { phase: "success", txHash: lastTx?.hash ?? "", hasNext: true } : { phase: "idle" });
  }, [lastTx, nextHref]);

  /** Whether the stage after the current one runs on another chain (bridge in between). */
  const upcomingCrossChain = (() => {
    const stages = meta.stages ?? [];
    const i = (meta.stage ?? 0) + (state.phase === "success" ? (state.steps ?? 1) - 1 : 0);
    const cur = stages[i];
    const nxt = stages[i + 1];
    return cur && nxt && cur.chainId !== nxt.chainId ? { from: cur.chainId, to: nxt.chainId } : null;
  })();

  return {
    meta, state, help, finished, claim, lastTx, arrivingFrom, upcomingCrossChain,
    /** The review line of the step being run (null before the server answered). */
    review: state.phase === "executing" || state.phase === "pending" ? review : null,
    /** The relayer pays this step's gas (show "Gas free · sponsored"). */
    sponsored,
    batch, onExecuteBatch, batchNote, walletName: connector?.name,
    stageChainId, isConnected: isConnected && !!address, walletChainId: chainId,
    onExecute, onNext, onRetry,
    /** The bridge step can be skipped (the user already has funds on the next chain). */
    skip, onSkip, skipped,
    dismissHelp: () => setHelp(null),
  };
}
