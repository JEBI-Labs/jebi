"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CallGetResponse } from "@jebi/core";
import { amountFieldOf } from "@jebi/ui/src/amount";
import { RunnableCard, type CardStepOver } from "../../../_components/RunnableCard";
import { Icon } from "../../../_components/ui/Icon";
import type { PasskeyOfferInfo } from "../../../_lib/passkey/offer";
import { PasskeyOffer } from "../PasskeyOffer";
import { ProofGate } from "../ProofGate";
import { reportStep, type RunReport } from "./report";

/** The card's one amount for the step on screen, when the chat could fill it in. */
export function amountInput(meta: CallGetResponse): { key: string; unit: string | null } | null {
  const stage = meta.stage ?? 0;
  const found = (meta.links.calls[0]?.parameters ?? []).flatMap((p) => {
    const f = amountFieldOf(meta, stage, p);
    return f ? [{ key: `${stage}:${p.name}`, unit: f.unit }] : [];
  });
  return found.length === 1 ? found[0] : null;
}

/** The signing page: the card, what the chat filled in, and where the result goes. */
export function RunClient({
  meta, shortId, picture, runId, amount, alreadyDone, passkey,
}: {
  meta: CallGetResponse;
  shortId: string;
  picture: string;
  /** The run the chat is waiting for; null when the page was opened without one. */
  runId: string | null;
  amount: string | null;
  alreadyDone: boolean;
  passkey?: PasskeyOfferInfo;
}) {
  const input = useMemo(() => ((meta.stage ?? 0) === 0 ? amountInput(meta) : null), [meta]);
  const filled = amount && input ? { [input.key]: amount } : undefined;
  const sign = `Check the card, then sign with your wallet${passkey ? " or a passkey" : ""}.`;
  const last = (meta.stages?.length ?? 1) - 1;
  const [result, setResult] = useState<"none" | "sending" | "sent" | "lost">("none");
  // One report at a time, in the order the steps ended.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const report = useCallback((step: RunReport, final: boolean) => {
    if (!runId) {
      if (final) setResult("sent");
      return;
    }
    if (final) setResult("sending");
    queue.current = queue.current.then(async () => {
      const ok = await reportStep(runId, shortId, step);
      if (final) setResult(ok ? "sent" : "lost");
    });
  }, [runId, shortId]);

  useEffect(() => {
    if (runId && !alreadyDone) queue.current = queue.current.then(() => reportStep(runId, shortId, {}));
  }, [alreadyDone, runId, shortId]);

  const onStep = useCallback((step: CardStepOver) => report(step, "stages" in step && step.stages.includes(last)), [last, report]);
  const onPasskey = useCallback((opHash: string) => report({ opHash }, true), [report]);

  if (alreadyDone) {
    return (
      <div className="cp-stage">
        <h1 className="cp-run-title">This run is done</h1>
        <p className="cp-run-lede">Its result is in your chat. To run the card again, open it from there or below.</p>
        <Link href={`/b/${shortId}`} className="btn btn-quiet">Open the card</Link>
      </div>
    );
  }
  return (
    <>
      <div className="cp-backdrop" aria-hidden="true" style={{ backgroundImage: `url(${JSON.stringify(picture)})` }} />
      <div className="cp-stage">
        <h1 className="sr-only">Run {meta.title}</h1>
        <p className="cp-run-lede" data-testid="run-lede">
          {filled
            ? <><span className="num">{amount}{input?.unit ? ` ${input.unit}` : ""}</span> was filled in from your chat. {sign}</>
            : sign}
        </p>
        <div className="cp-card">
          <RunnableCard meta={meta} detail openLink={false} initialValues={filled} onStep={onStep} />
        </div>
        <div className="cp-under">
          <ProofGate meta={meta} />
          {result !== "none" && <Result state={result} chat={!!runId} />}
          {passkey && <PasskeyOffer offer={passkey} meta={meta} shortId={shortId} onDone={onPasskey} />}
        </div>
      </div>
      <nav className="cp-foot" aria-label="JEBI">
        <Link href={`/b/${shortId}`} className="cp-foot-link">About this card</Link>
      </nav>
    </>
  );
}

function Result({ state, chat }: { state: "sending" | "sent" | "lost"; chat: boolean }) {
  const text = !chat ? "The card ran. You can close this page."
    : state === "sending" ? "The card ran. Waiting for the final block, then your chat gets the result…"
      : state === "sent" ? "Done. Go back to your chat to see the result. You can close this page."
        : "The card ran, but the result could not be passed to your chat. The transaction above is the proof.";
  return (
    <div className={`callout items-center ${state === "lost" ? "" : "callout-success"}`} role="status" data-testid="run-result" data-state={state}>
      {state === "sending" ? <span className="spinner" aria-hidden="true" /> : <Icon name={state === "lost" ? "info" : "check"} />}
      <span className="flex-1">{text}</span>
    </div>
  );
}
