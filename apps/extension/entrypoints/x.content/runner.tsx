import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BakCard, type BakBatch, type BakState } from '@jebi/ui';
import { timelinePicture } from '../../utils/picture';
import { approvalsStillNeeded, runStepSends, skippableStage, sendFailureMessage, type CallGetResponse, type CallPostResponse, type LinkedCall } from '@jebi/core';
import { isUserRejection } from '../../utils/bridge';
import { api, callGet, callPost, isBackgroundError } from '../../utils/messages';
import { chainName, explorerTxUrl, faucetsFor, GIWA_ID } from '../../utils/chains';
import { batchGroup, claimBody, flattenCalls, INSTALL_LINKS, isBatchUnavailable } from '../../utils/wallets';
import {
  arrivingFrom as arrivingFromOf, claimBackoffMs, claimStage, CLAIM_ATTEMPTS, fillHref, isChainMismatch,
  isInsufficientFunds, isNoWallet, plannedSends, searchOf, shortMessage, stageChainOf, totalValue, upcomingCrossChain,
} from '../../utils/stages';
import {
  eligibilityPath, readEligibility, readSponsorSubmit, shouldSponsor, signFailure, sponsoredRequest, SPONSORED_LABEL,
  type EligibilityAnswer,
} from '../../utils/sponsor';
import { IMAGE_ORIGINS, MARK_DATA_URI, SITE } from './config';
import { Callout, toast } from './ui/kit';
import { useIcon } from './icons';
import {
  atomicBatchSupported, balanceOf, connectWallet, rpcRead, sendCalls, sendTx, signTypedData, switchChain, tokenBalanceOf, useWallet,
  waitForCalls, waitForReceipt, WalletConnectionPendingError,
} from './wallet';

/**
 * Runs a card in place — the extension's port of the site's useCardRunner:
 * connect → switch to the stage's chain → POST for the unsigned tx(s) → balance check →
 * approvals (each confirmed) → the call → receipt → claim MOI points → advance stages.
 */

export type RunnerHelp =
  | { kind: 'wrong-network'; chainId: number }
  | { kind: 'insufficient-funds'; chainId: number; afterBridge: boolean }
  | { kind: 'no-wallet' }
  | { kind: 'wallet-connection-pending'; message: string }
  | { kind: 'rpc'; message: string }
  /** The relayer answered "paused" after the signature: nothing was sent; the next press pays as usual. */
  | { kind: 'sponsor-paused'; message: string }
  | null;

export interface PointsClaim {
  status: 'pending' | 'credited' | 'already' | 'failed' | 'link-required' | 'before-link';
  points?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * POST /api/points/claim, retried while the server's RPC has not seen the receipt yet (409).
 * Several stages of one batch go as `{ stages, stage }` (the API reads `stages` for a smart-account
 * batch and `stage` otherwise); a 400 on that shape is retried once in the single-stage form.
 */
export async function claimPoints(
  shortId: string, txHash: string, stages: number[] | undefined, account: string | null,
): Promise<PointsClaim> {
  let body: Record<string, unknown> = claimBody(shortId, txHash, stages);
  for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
    const res = await api<{ alreadyClaimed?: boolean; credited?: Array<{ account: string; points: number }> }>(
      'POST', '/api/points/claim', body,
    );
    if (isBackgroundError(res)) {
      await sleep(1500);
      continue;
    }
    if (res.status === 409) {
      await sleep(claimBackoffMs(attempt));
      continue;
    }
    if (res.status === 400 && 'stages' in body) {
      // An API without batch claims: credit the first stage, as before.
      body = claimBody(shortId, txHash, stages?.slice(0, 1));
      continue;
    }
    if (res.status === 403) return { status: 'link-required' };
    if (res.status === 422) return { status: 'before-link' };
    if (!res.ok) return { status: 'failed' };
    if (res.body?.alreadyClaimed) return { status: 'already' };
    const mine = (res.body?.credited ?? []).filter((c) => c.account?.toLowerCase() === account?.toLowerCase());
    return { status: 'credited', points: mine.reduce((s, c) => s + c.points, 0) };
  }
  return { status: 'failed' };
}

/** The stages that will run in one confirmation, with each stage's own metadata (for its inputs). */
export interface BatchPlan {
  stages: number[];
  chainId: number;
  metas: CallGetResponse[];
}

export function useCardRunner(shortId: string, initialMeta: CallGetResponse) {
  const [meta, setMeta] = useState(initialMeta);
  const [state, setState] = useState<BakState>({ phase: 'idle' });
  const [help, setHelp] = useState<RunnerHelp>(null);
  const [nextHref, setNextHref] = useState<string | null>(null);
  const [claim, setClaim] = useState<PointsClaim | null>(null);
  const [lastTx, setLastTx] = useState<{ hash: string; chainId: number } | null>(null);
  const [arrivingFrom, setArrivingFrom] = useState<number | null>(null);
  const [finished, setFinished] = useState(false);
  /** The server's plain-words review of what the wallet is about to ask (approvals, spender, call), as on the site. */
  const [review, setReview] = useState<string | null>(null);
  const busy = useRef(false);
  const showPreconfirmation = useCallback((hash: string) => {
    setState((s) => s.phase === 'pending' && s.txHash === hash ? { ...s, preconfirmed: true } : s);
  }, []);
  /** Stages skipped in this run (a bridge the wallet did not need). */
  const [skipped, setSkipped] = useState<number[]>([]);
  const wallet = useWallet();
  /** One confirmation for the same-chain stages from here on, when the wallet can batch. */
  const [plan, setPlan] = useState<BatchPlan | null>(null);
  /** Set when the wallet turned batching down: this card then runs step by step. */
  const [batchOff, setBatchOff] = useState(false);

  useEffect(() => setMeta(initialMeta), [initialMeta]);

  const stageChainId = stageChainOf(meta);

  // ---- sponsored gas ("Gas free · sponsored", JEBI_RELAYER_KEY on the server) ----
  // Asked only when the API marks the step `sponsorable`; any failure means "pay as usual".
  const [eligibility, setEligibility] = useState<EligibilityAnswer | null>(null);
  /** Set once sponsorship was refused, paused or failed for this card: it then runs paid. */
  const [sponsorOff, setSponsorOff] = useState(false);
  const stageIndex = meta.stage ?? 0;
  const stageSponsorable = !!meta.stages?.[stageIndex]?.sponsorable && stageChainId === GIWA_ID;
  const sponsorAccount = wallet.status === 'connected' ? wallet.account : null;
  useEffect(() => {
    let live = true;
    setEligibility(null);
    if (!stageSponsorable || !sponsorAccount || sponsorOff) return;
    void api<unknown>('GET', eligibilityPath(shortId, stageIndex, sponsorAccount)).then((res) => {
      if (live) setEligibility(isBackgroundError(res) || !res.ok ? null : readEligibility(res.body));
    });
    return () => {
      live = false;
    };
  }, [shortId, stageIndex, stageSponsorable, sponsorAccount, sponsorOff]);

  // Decide on batching once connected: same-chain stages from here, and a wallet whose
  // capabilities report atomic batches on that chain (EIP-5792). Otherwise step by step.
  const groupKey = `${meta.stage ?? 0}:${(meta.stages ?? []).length}`;
  useEffect(() => {
    let live = true;
    setPlan(null);
    const account = wallet.status === 'connected' ? wallet.account : null;
    const stages = meta.stages ?? [];
    const group = batchGroup(stages, meta.stage ?? 0);
    if (!account || batchOff || group.length < 2) return;
    void (async () => {
      if (!(await atomicBatchSupported(account, stageChainId))) return;
      const metas: CallGetResponse[] = [meta];
      for (const i of group.slice(1)) {
        const res = await callGet(shortId, `?stage=${i}`);
        if (isBackgroundError(res)) return;
        metas.push(res);
      }
      if (live) setPlan({ stages: group, chainId: stageChainId, metas });
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupKey, shortId, wallet.status, wallet.account, wallet.chosen, batchOff, stageChainId]);

  const sponsored = shouldSponsor({ sponsorable: stageSponsorable, eligibility, off: sponsorOff, batching: !!plan && !batchOff });

  /**
   * Signs and submits one sponsored step: a fresh eligibility answer for these inputs, the EIP-712
   * signature (eth_signTypedData_v4, no transaction), then POST /api/sponsor.
   */
  const runSponsored = useCallback(async (account: `0x${string}`, values: Record<string, string>): Promise<
    { kind: 'ok'; txHash: `0x${string}` } | { kind: 'paused' | 'error'; message: string } | 'cancelled' | 'fallback'
  > => {
    const res = await api<unknown>('GET', eligibilityPath(shortId, stageIndex, account, values));
    const fresh = isBackgroundError(res) || !res.ok ? null : readEligibility(res.body);
    if (!fresh?.eligible) return 'fallback';
    const req = sponsoredRequest({ shortId, stage: stageIndex, account, eligibility: fresh, params: values, nowSeconds: Math.floor(Date.now() / 1000) });
    let signature: `0x${string}`;
    try {
      signature = await signTypedData(account, req.json, GIWA_ID);
    } catch (err) {
      return signFailure(err);
    }
    const out = await api<unknown>('POST', '/api/sponsor', req.body(signature));
    if (isBackgroundError(out)) return { kind: 'error', message: 'Could not reach the JEBI server.' };
    return readSponsorSubmit(out.status, out.body);
  }, [shortId, stageIndex]);

  /**
   * Sends payloads as one atomic EIP-5792 batch and follows it to a receipt. Returns the tx hash,
   * or 'fallback' when the wallet turned the method down before anything was submitted.
   */
  const sendBatch = useCallback(async (payloads: CallPostResponse[], chainId: number, steps = 1): Promise<string | 'fallback' | null> => {
    let id: string;
    try {
      id = await sendCalls(chainId, flattenCalls(payloads));
    } catch (err) {
      if (!isUserRejection(err) && isBatchUnavailable(err)) {
        setBatchOff(true);
        return 'fallback';
      }
      throw err;
    }
    setState({ phase: 'pending', txHash: '', steps });
    const out = await waitForCalls(id);
    if (out.state !== 'pending' && out.txHash) {
      const hash = out.txHash;
      setLastTx({ hash, chainId });
      setState({ phase: 'pending', txHash: hash, steps });
      const receipt = await waitForReceipt(hash, chainId, () => showPreconfirmation(hash));
      if (receipt === 'success' && out.state === 'success') return hash;
      if (receipt !== 'success') {
        setState({
          phase: 'error',
          message: receipt === 'reverted' ? 'The batch reverted on-chain.' : 'Timed out waiting for the batch block to seal. Check the explorer before retrying.',
        });
        return null;
      }
    }
    setState({ phase: 'error', message: out.state === 'failed' ? out.reason : 'Timed out waiting for the batch.' });
    return null;
  }, [showPreconfirmation]);

  const onExecute = useCallback(
    async (call: LinkedCall, values: Record<string, string>, batchValues?: Record<number, Record<string, string>>) => {
      if (busy.current) return;
      busy.current = true;
      setHelp(null);
      setReview(null);
      try {
        // 1. Wallet: connecting is its own press, so the wallet never prompts twice unasked.
        let account = wallet.status === 'connected' ? wallet.account : null;
        if (!account) {
          setState({ phase: 'executing' });
          await connectWallet();
          setState({ phase: 'idle' });
          return;
        }

        // 2. The stage's network (GIWA Sepolia, or Ethereum Sepolia for an L1-side stage).
        if (wallet.chainId !== stageChainId) {
          try {
            await switchChain(stageChainId);
          } catch (err) {
            setState({ phase: 'idle' });
            if (!isUserRejection(err)) setHelp({ kind: 'wrong-network', chainId: stageChainId });
            return;
          }
        }

        setState({ phase: 'executing' });

        // 3s. Sponsored step: the wallet signs an EIP-712 message, the JEBI relayer sends and pays.
        if (sponsored && !batchValues) {
          const outcome = await runSponsored(account as `0x${string}`, values);
          if (outcome === 'cancelled') {
            setState({ phase: 'idle' });
            return;
          }
          if (outcome !== 'fallback') {
            if (outcome.kind === 'paused') {
              // Nothing was sent. The card now shows the normal cost; the next press pays as usual.
              setSponsorOff(true);
              setState({ phase: 'idle' });
              setHelp({ kind: 'sponsor-paused', message: outcome.message });
              return;
            }
            if (outcome.kind === 'error') {
              setSponsorOff(true);
              setState({ phase: 'error', message: `${outcome.message} You can retry and pay the gas yourself.` });
              return;
            }
            if (outcome.kind !== 'ok') return;
            const hash = outcome.txHash;
            setState({ phase: 'pending', txHash: hash });
            setLastTx({ hash, chainId: GIWA_ID });
            const receipt = await waitForReceipt(hash, GIWA_ID, () => showPreconfirmation(hash));
            if (receipt !== 'success') {
              setState({
                phase: 'error',
                message: receipt === 'timeout'
                  ? 'Timed out waiting for confirmation. Check the explorer before retrying.'
                  : 'The sponsored transaction reverted on-chain. It cost you nothing.',
              });
              return;
            }
            setClaim({ status: 'pending' });
            const one = claimStage(meta);
            void claimPoints(shortId, hash, one === undefined ? undefined : [one], account).then(setClaim);
            const next = (meta.stages?.length ?? 1) > stageIndex + 1 ? `/api/calls/${shortId}?stage=${stageIndex + 1}` : null;
            setNextHref(next);
            setState({ phase: 'success', txHash: hash, hasNext: !!next, blockConfirmed: true });
            if (!next) setFinished(true);
            return;
          }
          // 'fallback': not eligible for these inputs, or the wallet cannot sign typed data — pay as usual.
          setSponsorOff(true);
        }

        // 3a. One confirmation for the whole same-chain group (EIP-5792), when the wallet can.
        if (plan && !batchOff && batchValues) {
          const n = plan.stages.length;
          setState({ phase: 'executing', steps: n });
          const payloads: CallPostResponse[] = [];
          for (const [k, i] of plan.stages.entries()) {
            const m = plan.metas[k];
            const link = k === 0 ? call : m.links.calls[0];
            const vals = batchValues[i] ?? (k === 0 ? values : {});
            const r = await callPost(shortId, searchOf(fillHref(link.href, vals)), account);
            if (isBackgroundError(r)) {
              setState({ phase: 'error', message: plan.stages.length > 1 ? `Step ${i + 1}: ${r.error}` : r.error });
              return;
            }
            payloads.push(r);
          }
          const balance = await balanceOf(account, plan.chainId);
          const need = totalValue(payloads.flatMap((p) => [...(p.approvals ?? []), p.transaction]));
          if (balance !== null && (balance === 0n || balance < need)) {
            setState({ phase: 'idle' });
            setHelp({ kind: 'insufficient-funds', chainId: plan.chainId, afterBridge: arrivingFrom !== null });
            return;
          }
          const hash = await sendBatch(payloads, plan.chainId, n);
          if (hash === null) return;
          if (hash !== 'fallback') {
            setClaim({ status: 'pending' });
            void claimPoints(shortId, hash, (meta.stages?.length ?? 1) > 1 ? plan.stages : undefined, account).then(setClaim);
            const next = payloads[payloads.length - 1].next?.href ?? null;
            setNextHref(next);
            // `steps` makes the card mark every batched step done and count past them.
            setState({ phase: 'success', txHash: hash, hasNext: !!next, steps: n, blockConfirmed: true });
            if (!next) setFinished(true);
            return;
          }
          // The wallet has no batching after all: continue step by step from this stage.
          setState({ phase: 'executing' });
        }

        // 3. Unsigned transaction(s) from the card server.
        const res = await callPost(shortId, searchOf(fillHref(call.href, values)), account);
        if (isBackgroundError(res)) {
          setState({ phase: 'error', message: res.error });
          return;
        }
        // Shown on the card before the wallet opens (web audit C-2/C-3).
        setReview(typeof res.review?.summary === 'string' ? res.review.summary : null);
        const sends = plannedSends(res, stageChainId);

        // 4. Balance up front: an empty wallet is the most common first-run dead end.
        const txChain = sends[sends.length - 1].chainId;
        const balance = await balanceOf(account, txChain);
        if (balance !== null && (balance === 0n || balance < totalValue(sends.map((s) => s.tx)))) {
          setState({ phase: 'idle' });
          setHelp({ kind: 'insufficient-funds', chainId: txChain, afterBridge: arrivingFrom !== null });
          return;
        }

        // 5. Approvals and the call. An approve the existing allowance already covers is skipped
        // (a retry used to approve twice). With approvals left: one confirmation when the wallet
        // batches; else one at a time, each approve confirmed AND its allowance visible through
        // our RPC, then the call with our own gas estimate (a wallet that estimates against state
        // it has not seen yet falls back to a gas limit GIWA refuses).
        const read = rpcRead(txChain);
        const approvals = await approvalsStillNeeded(read, account, res.approvals ?? []);
        let finalHash = '';
        if (approvals.length > 0 && !batchOff && sends.every((x) => x.chainId === stageChainId)
          && (await atomicBatchSupported(account, stageChainId))) {
          const hash = await sendBatch([{ ...res, approvals }], stageChainId);
          if (hash === null) return;
          if (hash !== 'fallback') finalHash = hash;
        }
        if (!finalHash) {
          const out = await runStepSends({
            account,
            readFor: rpcRead,
            send: async (tx, _kind, gas) => {
              const hash = await sendTx(tx, tx.chainId ?? stageChainId, gas);
              setState({ phase: 'pending', txHash: hash });
              setLastTx({ hash, chainId: tx.chainId ?? stageChainId });
              return hash;
            },
            wait: (hash, tx) => waitForReceipt(hash, tx.chainId ?? stageChainId, () => showPreconfirmation(hash)),
          }, approvals, res.transaction, stageChainId);
          if (out.kind === 'funds') {
            setState({ phase: 'idle' });
            setHelp({ kind: 'insufficient-funds', chainId: txChain, afterBridge: arrivingFrom !== null });
            return;
          }
          if (out.kind === 'would-revert') {
            setState({ phase: 'error', message: out.message });
            return;
          }
          if (out.kind === 'failed') {
            setState({
              phase: 'error',
              message:
                out.outcome === 'timeout'
                  ? 'Timed out waiting for confirmation. Check the explorer before retrying.'
                  : out.which === 'approval'
                    ? 'The token approval reverted on-chain.'
                    : 'The transaction reverted on-chain. Nothing was charged except gas.',
            });
            return;
          }
          finalHash = out.hash;
        }

        // 6. Points, then the next stage.
        setClaim({ status: 'pending' });
        const one = claimStage(meta);
        void claimPoints(shortId, finalHash, one === undefined ? undefined : [one], account).then(setClaim);
        const next = res.next?.href ?? null;
        setNextHref(next);
        setState({ phase: 'success', txHash: finalHash, hasNext: !!next, blockConfirmed: true });
        if (!next) setFinished(true);
      } catch (err) {
        if (isUserRejection(err)) {
          setState({ phase: 'idle' });
          return;
        }
        if (isNoWallet(err)) {
          setState({ phase: 'idle' });
          setHelp({ kind: 'no-wallet' });
          return;
        }
        if (err instanceof WalletConnectionPendingError) {
          setState({ phase: 'idle' });
          setHelp({ kind: 'wallet-connection-pending', message: err.message });
          return;
        }
        if (isInsufficientFunds(err)) {
          setState({ phase: 'idle' });
          setHelp({ kind: 'insufficient-funds', chainId: stageChainId, afterBridge: arrivingFrom !== null });
          return;
        }
        if (isChainMismatch(err)) {
          setState({ phase: 'idle' });
          setHelp({ kind: 'wrong-network', chainId: stageChainId });
          return;
        }
        const explained = sendFailureMessage(err);
        if (explained) {
          setState({ phase: 'error', message: explained });
          return;
        }
        setState({ phase: 'error', message: 'Something went wrong talking to the network.' });
        setHelp({ kind: 'rpc', message: shortMessage(err) });
      } finally {
        busy.current = false;
      }
    },
    [arrivingFrom, batchOff, meta, plan, runSponsored, sendBatch, shortId, showPreconfirmation, sponsored, stageChainId, stageIndex, wallet.account, wallet.chainId, wallet.status],
  );

  /** The card's "Run all N steps": every batched stage's inputs, keyed by stage index. */
  const onExecuteBatch = useCallback(
    (values: Record<number, Record<string, string>>) => {
      const call = meta.links.calls[0];
      if (call) void onExecute(call, values[meta.stage ?? 0] ?? {}, values);
    },
    [meta, onExecute],
  );

  /** Load the next stage of a chain call into the same card. */
  const onNext = useCallback(async () => {
    if (!nextHref) return;
    setState({ phase: 'loading' });
    setHelp(null);
    const res = await callGet(shortId, searchOf(nextHref));
    if (isBackgroundError(res)) {
      setState({ phase: 'error', message: res.error });
      return;
    }
    setArrivingFrom(arrivingFromOf(meta, res));
    setMeta(res);
    setNextHref(null);
    setClaim(null);
    setState({ phase: 'idle' });
  }, [meta, nextHref, shortId]);

  /** Skip this step (not the last) when the wallet already has what it makes, e.g. ETH on GIWA. */
  const onSkip = useCallback(async () => {
    const s = skippableStage(meta);
    if (!s || busy.current) return;
    setState({ phase: 'loading' });
    setHelp(null);
    const res = await callGet(shortId, `?stage=${s.next}`);
    if (isBackgroundError(res)) {
      setState({ phase: 'error', message: res.error });
      return;
    }
    setArrivingFrom(null); // nothing was bridged, so no funds are in flight
    setSkipped((prev) => [...prev, s.next - 1]);
    setMeta(res);
    setNextHref(null);
    setClaim(null);
    setState({ phase: 'idle' });
  }, [meta, shortId]);

  const onRetry = useCallback(() => {
    setHelp(null);
    // Retrying after a failed next-stage load retries the load, not the stage.
    setState(nextHref ? { phase: 'success', txHash: lastTx?.hash ?? '', hasNext: true, blockConfirmed: true } : { phase: 'idle' });
  }, [lastTx, nextHref]);

  return {
    meta, state, help, claim, lastTx, arrivingFrom, finished, stageChainId, wallet, plan: batchOff ? null : plan, onExecuteBatch,
    sponsored,
    /** The review line of the step being run (null before the server answered and once it is done). */
    review: state.phase === 'executing' || state.phase === 'pending' ? review : null,
    upcomingCrossChain: upcomingCrossChain(meta),
    onExecute, onNext, onRetry,
    /** This step can be skipped: a later step exists (see skippableStage). */
    skip: state.phase === 'idle' ? skippableStage(meta) : null, onSkip, skipped,
  };
}

/** "Sponsorship is paused: the JEBI relayer is low on gas. You can still…" → "The JEBI relayer is low on gas." */
function pausedReason(message: string): string {
  const first = message.replace(/^Sponsorship is paused:?\s*/i, '').split(/(?<=\.)\s/)[0]?.trim() ?? '';
  if (!first || /^sponsorship is not enabled/i.test(first)) return 'The JEBI relayer is not paying gas right now.';
  return first.charAt(0).toUpperCase() + first.slice(1);
}

function HelpNote({ help }: { help: NonNullable<RunnerHelp> }) {
  if (help.kind === 'no-wallet') {
    return (
      <Callout tone="warn" title="No wallet found" testId="help-no-wallet"
        links={[...INSTALL_LINKS, { label: 'Setup guide', href: SITE.guide }]}>
        JEBI cards run in MetaMask or OKX Wallet. Install one, reload X, and press the button again.
      </Callout>
    );
  }
  if (help.kind === 'wrong-network') {
    return (
      <Callout tone="warn" title={`Switch your wallet to ${chainName(help.chainId)}`} testId="help-wrong-network">
        This step runs on {chainName(help.chainId)}. Approve the network switch in your wallet, then press the button again.
      </Callout>
    );
  }
  if (help.kind === 'wallet-connection-pending') {
    return (
      <Callout tone="warn" title="Wallet approval pending" testId="help-wallet-pending">
        {help.message}
      </Callout>
    );
  }
  if (help.kind === 'insufficient-funds') {
    return (
      <Callout tone="warn" title={`Not enough ETH on ${chainName(help.chainId)}`} testId="help-no-funds"
        links={faucetsFor(help.chainId).map((f) => ({ label: f.name, href: f.url }))}>
        {help.afterBridge
          ? 'If you just bridged, the funds may still be on their way (about 1–3 minutes). Otherwise top up from a faucet, then press the button again.'
          : 'This call and its gas are paid in Sepolia ETH, which is free from a faucet. Top up, then press the button again.'}
      </Callout>
    );
  }
  if (help.kind === 'sponsor-paused') {
    return (
      <Callout tone="warn" title="Sponsorship is paused" testId="help-sponsor-paused">
        {pausedReason(help.message)} Nothing was sent. Press the button again to pay the gas yourself.
      </Callout>
    );
  }
  return (
    <Callout tone="danger" title="The network did not respond as expected" testId="help-rpc">
      <p>{help.message}</p>
      <p>GIWA Sepolia RPCs occasionally hiccup. Press Retry; your funds were not moved.</p>
    </Callout>
  );
}

/** The shared BAK card wired to the runner, with the stage list, trust, commission and notices. */
export function RunnableCard({ shortId, meta: initialMeta, onFinished }: {
  shortId: string;
  meta: CallGetResponse;
  onFinished?: () => void;
}) {
  const r = useCardRunner(shortId, initialMeta);
  const { meta, state, help, wallet } = r;
  const connected = wallet.status === 'connected';
  // The amount figure's "Balance" and Max: read through the background RPC, hidden when unknown.
  const account = connected ? wallet.account : null;
  const getBalance = useMemo(
    () => account
      ? (a: { chainId: number; token?: `0x${string}` }) => (a.token ? tokenBalanceOf(account, a.token, a.chainId) : balanceOf(account, a.chainId))
      : undefined,
    [account],
  );
  const chain = meta.chainId ?? GIWA_ID;
  // The card's picture (docs/images.md): a preset maps to the embedded house thumbnail; an upload
  // is fetched by the background worker and shown full-bleed (utils/picture.ts).
  const pick = timelinePicture(meta.icon, MARK_DATA_URI, MARK_DATA_URI, IMAGE_ORIGINS);
  const fetched = useIcon(pick.fetchUrl);
  const { icon, picture } = timelinePicture(meta.icon, fetched, MARK_DATA_URI, IMAGE_ORIGINS);

  useEffect(() => {
    if (r.finished) onFinished?.();
  }, [onFinished, r.finished]);

  // Points earned get one toast (the card's success row shows them too).
  const claimStatus = r.claim?.status;
  useEffect(() => {
    if (claimStatus === 'credited') {
      toast({ tone: 'points', title: `+${r.claim?.points ?? 10} MOI`, body: 'Credited for this run.' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claimStatus]);

  // One confirmation for the same-chain steps from here, when the wallet can batch (EIP-5792).
  const batch: BakBatch | undefined = r.plan && connected
    ? {
      stages: r.plan.stages,
      walletName: wallet.walletName ?? undefined,
      inputs: r.plan.stages.map((stage, k) => ({
        stage,
        label: meta.stages?.[stage]?.label ?? `Step ${stage + 1}`,
        parameters: r.plan!.metas[k].links.calls[0]?.parameters ?? [],
      })),
    }
    : undefined;
  const notes = [
    help && <HelpNote key="help" help={help} />,
    !help && r.arrivingFrom !== null && state.phase === 'idle' && (
      <Callout key="arrive" tone="warn" testId="cross-chain-wait" role="note">
        The previous step ran on {chainName(r.arrivingFrom)}. Bridged funds reach{' '}
        {chainName(chain)} in about 1–3 minutes. If this wallet already holds enough there, continue now.
      </Callout>
    ),
    state.phase === 'success' && state.hasNext && r.upcomingCrossChain && (
      <Callout key="upcoming" tone="warn" testId="cross-chain-next" role="note">
        The next step runs on {chainName(r.upcomingCrossChain.to)}. Your funds take about 1–3 minutes to arrive there;
        the card switches your wallet network for you.
      </Callout>
    ),
    !help && r.review && (
      <Callout key="review" testId="approve-review" role="note">{r.review}</Callout>
    ),
    !help && connected && wallet.chainId !== chain && state.phase === 'idle' && (
      <Callout key="switch">This step runs on {chainName(chain)}. Your wallet will ask to switch network.</Callout>
    ),
    !help && wallet.status === 'none' && state.phase === 'idle' && <HelpNote key="nowallet" help={{ kind: 'no-wallet' }} />,
  ].filter(Boolean);

  return (
    <div>
      <BakCard
        key={`${meta.label}:${meta.stage ?? 0}`}
        meta={{ ...meta, icon }}
        picture={picture}
        state={state}
        onExecute={r.onExecute}
        onRetry={r.onRetry}
        onNext={r.onNext}
        skipped={r.skipped}
        onSkip={r.skip ? () => void r.onSkip() : undefined}
        showTrust
        showCommission
        buttonLabel={connected ? undefined : 'Connect wallet'}
        getBalance={getBalance}
        batch={batch}
        onExecuteBatch={r.onExecuteBatch}
        notice={notes.length ? <>{notes}</> : undefined}
        txUrl={(hash) => explorerTxUrl(hash, r.lastTx?.chainId ?? chain)}
        {...(r.sponsored && !batch ? { amount: SPONSORED_LABEL, sponsored: true } : {})}
        openHref={SITE.card(shortId)}
        points={r.claim?.status === 'credited' ? (r.claim.points ?? 10) : undefined}
      />
      {r.claim && (
        <p className="jx-claim" aria-live="polite" data-testid="points-claim">
          {r.claim.status === 'pending' && 'Crediting your MOI points…'}
          {r.claim.status === 'credited' && (
            <>
              Credited to your MOI points.{' '}
              <a href={SITE.points} target="_blank" rel="noopener noreferrer">See your points</a>
            </>
          )}
          {r.claim.status === 'already' && 'Points for this transaction were already credited.'}
          {r.claim.status === 'failed' && 'Your transaction confirmed, but points could not be credited right now.'}
          {r.claim.status === 'link-required' && <>Transaction confirmed. <a href={SITE.points} target="_blank" rel="noopener noreferrer">Link X on the Points page</a> to earn MOI on future runs.</>}
          {r.claim.status === 'before-link' && 'This transaction confirmed before you linked X. Your next eligible run can earn MOI.'}
        </p>
      )}
    </div>
  );
}
