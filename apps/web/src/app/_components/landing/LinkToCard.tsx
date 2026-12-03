"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BakCard, cardKind, type BakState } from "@jebi/ui";
import { MOI_POINTS } from "@jebi/core";
import { CARD_PICTURES } from "../RunnableCard";
import { Icon } from "../ui/Icon";
import { useInView, useReducedMotion } from "./motion";
import { previewMeta, type LandingBlock } from "./preview";

/**
 * "A link becomes a card": a feed post with a plain card link unfurls into the call card, the pill
 * is pressed and each step of the chain call fills in. A demonstration only: the card is the real
 * card component in preview mode, nothing is built, signed or sent.
 */

type Frame =
  | { kind: "link" }
  | { kind: "card" }
  | { kind: "press" }
  | { kind: "run"; stage: number; sub: "executing" | "pending" }
  | { kind: "done" };

const FRAMES: Frame[] = [
  { kind: "link" },
  { kind: "card" },
  { kind: "press" },
  { kind: "run", stage: 0, sub: "executing" },
  { kind: "run", stage: 0, sub: "pending" },
  { kind: "run", stage: 1, sub: "executing" },
  { kind: "run", stage: 1, sub: "pending" },
  { kind: "run", stage: 2, sub: "executing" },
  { kind: "run", stage: 2, sub: "pending" },
  { kind: "done" },
];
const HOLD: Record<Frame["kind"], number> = { link: 1500, card: 1700, press: 240, run: 0, done: 0 };
const RUN_HOLD = { executing: 520, pending: 680 };
const CARD_AT = 1;
const RUN_AT = 2;

const CAPTIONS = [
  { title: "One link", body: "Post a card link like any other link: on X, in a chat, on a web page." },
  { title: "One card", body: "The link opens into the card itself: what it does, which verified blocks it uses, what it costs." },
  { title: "One tap", body: "A follower presses the pill and confirms in their wallet. Each step of a chain call fills in as it lands on GIWA." },
];

function captionOf(f: Frame): number {
  return f.kind === "link" ? 0 : f.kind === "card" ? 1 : 2;
}

export function LinkToCard({ blocks, host }: { blocks: LandingBlock[]; host: string }) {
  const reduced = useReducedMotion();
  const [ref, inView] = useInView<HTMLDivElement>({ threshold: 0.45 });
  // null until the visitor touches a control: the sequence then plays by itself once it is in
  // view (with reduced motion it rests on the card instead). The run itself always plays through.
  const [picked, setFrame] = useState<number | null>(null);
  const [autoPick, setAuto] = useState<boolean | null>(null);
  const auto = autoPick ?? (inView && !reduced);
  const frame = picked ?? (reduced ? CARD_AT : 0);
  const f = FRAMES[frame];

  useEffect(() => {
    if (f.kind === "done") return;
    const stepping = f.kind === "press" || f.kind === "run";
    if (!stepping && !auto) return;
    const ms = f.kind === "run" ? RUN_HOLD[f.sub] : HOLD[f.kind];
    const t = window.setTimeout(() => setFrame(Math.min(frame + 1, FRAMES.length - 1)), ms);
    return () => window.clearTimeout(t);
  }, [f, frame, auto]);

  /** The pill or the step button: link → card → run; once done, from the top. */
  const advance = useCallback(() => {
    setAuto(false);
    const k = FRAMES[frame].kind;
    setFrame(k === "link" ? CARD_AT : k === "card" ? RUN_AT : k === "done" ? 0 : frame);
  }, [frame]);

  const jump = (caption: number) => {
    setAuto(false);
    setFrame(caption === 0 ? 0 : caption === 1 ? CARD_AT : RUN_AT);
  };

  const replay = () => {
    setFrame(0);
    setAuto(!reduced);
  };

  const stage = f.kind === "run" ? f.stage : f.kind === "done" ? blocks.length - 1 : 0;
  const meta = useMemo(
    () => previewMeta(blocks, { stage, title: "Mint, wrap, tip", description: "Mint a GOURD, wrap ETH into WETH, then tip the creator. Three verified blocks, one card." }),
    [blocks, stage],
  );
  const state: BakState =
    f.kind === "run" ? (f.sub === "executing" ? { phase: "executing" } : { phase: "pending", txHash: "" })
      : f.kind === "done" ? { phase: "success", txHash: "" }
        : { phase: "idle" };

  const cap = captionOf(f);
  const unfurled = f.kind !== "link";
  const running = f.kind === "press" || f.kind === "run";
  const control = f.kind === "link" ? "Open the card" : f.kind === "card" ? "Press the pill" : f.kind === "done" ? "Play again" : "Running…";
  const status = f.kind === "link" ? "A post with a card link." : f.kind === "card" ? "The link opened into the card." : f.kind === "done" ? `All ${blocks.length} steps done.` : f.kind === "run" ? `Step ${f.stage + 1} of ${blocks.length}.` : "";

  return (
    <div ref={ref} className="l2c" data-frame={f.kind}>
      <div className="l2c-copy">
        <ol className="l2c-steps" aria-label="Sequence">
          {CAPTIONS.map((c, i) => (
            <li key={c.title}>
              <button type="button" className="l2c-step" aria-current={cap === i ? "step" : undefined} onClick={() => jump(i)}>
                <span className="step-num">{String(i + 1).padStart(2, "0")}</span>
                <span className="l2c-step-text">
                  <span className="l2c-step-title">{c.title}</span>
                  <span className="l2c-step-body">{c.body}</span>
                </span>
                <i className="l2c-step-bar" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-quiet btn-sm" onClick={f.kind === "done" ? replay : advance} disabled={running}>
            {control}
            {f.kind !== "done" && !running ? <Icon name="arrow-right" size={14} /> : null}
          </button>
          {f.kind !== "link" && f.kind !== "done" && !running && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={replay}>Play again</button>
          )}
        </div>
        <p className="sr-only" aria-live="polite">{status}</p>
      </div>

      <div className="l2c-stage">
        <p className="l2c-preview"><span className="l2c-preview-dot" aria-hidden="true" />Preview — nothing is signed</p>
        <article className="l2c-post" aria-label="Example post">
          <span className="l2c-avatar" aria-hidden="true">Y</span>
          <div className="min-w-0 flex-1">
            <p className="l2c-byline"><span className="text-text">You</span><span>now</span></p>
            <p className="l2c-text">
              Mint a GOURD, wrap some ETH and tip me, in one card:{" "}
              <span className="l2c-link" data-unfurled={unfurled}>{host}/b/…</span>
            </p>
            <div className="l2c-slot">
              {/* Before it opens, the link shows as an ordinary link preview, not a loading placeholder. */}
              <div className="l2c-unfurl" aria-hidden="true" data-on={!unfurled}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a small static photograph */}
                <img className="l2c-unfurl-pic" src={`${CARD_PICTURES}/${cardKind(meta).picture}.jpg`} alt="" loading="lazy" />
                <span className="l2c-unfurl-text">
                  <span className="meta num">{host}</span>
                  <span className="l2c-unfurl-title">{meta.title}</span>
                  <span className="meta">{meta.description}</span>
                </span>
              </div>
              <div
                className="l2c-card"
                data-on={unfurled}
                data-press={f.kind === "press" || undefined}
                data-advance={f.kind === "card" || f.kind === "done" || undefined}
                inert={!unfurled}
                onClick={(e) => {
                  if ((e.target as Element).closest(".jebi-bak__foot") && (f.kind === "card" || f.kind === "done")) (f.kind === "done" ? replay : advance)();
                }}
              >
                <BakCard
                  meta={meta}
                  state={state}
                  onExecute={() => {}}
                  onRetry={() => {}}
                  variant="full"
                  pictureBase={CARD_PICTURES}
                  preview
                  inert
                  lazy
                  creatorName="you"
                  points={f.kind === "done" ? MOI_POINTS.execute : undefined}
                />
              </div>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}
