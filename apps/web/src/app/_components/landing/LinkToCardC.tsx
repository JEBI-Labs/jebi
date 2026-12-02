"use client";

import "./LinkToCardC.css";
import { BakCard, cardKind } from "@jebi/ui";
import { MOI_POINTS } from "@jebi/core";
import { CARD_PICTURES } from "../RunnableCard";
import { Icon } from "../ui/Icon";
import { useInView, useReducedMotion } from "./motion";
import type { LandingBlock } from "./preview";
import { DEMO_POST, RUN_HOLD, runFrames, stageOf, stateOf, useDemoMeta, useSequence, type RunFrame } from "./l2cDemo";

/**
 * Variation C, "Paste it": a composer holding a pasted card link, and what the link carries read
 * out of it one part at a time (title, steps, pill) while the card assembles from those parts in
 * the place of the link preview. Then the pill is pressed and the chain call runs once.
 */

type Frame = { kind: "link" } | { kind: "build"; part: 1 | 2 | 3 } | RunFrame;

export function LinkToCardC({ blocks, host }: { blocks: LandingBlock[]; host: string }) {
  const frames: Frame[] = [{ kind: "link" }, { kind: "build", part: 1 }, { kind: "build", part: 2 }, { kind: "build", part: 3 }, ...runFrames(blocks.length)];
  const reduced = useReducedMotion();
  const [ref, inView] = useInView<HTMLDivElement>({ threshold: 0.4 });
  const seq = useSequence(frames.length, holdC, { start: inView, reduced, rest: 3 });
  const f = frames[seq.i] ?? frames[0];
  const meta = useDemoMeta(blocks, stageOf(f, blocks.length));
  // How much of the card is read out of the link: 0 the preview, 3 the whole card.
  const built = f.kind === "link" ? 0 : f.kind === "build" ? f.part : 3;
  const status = built === 0 ? "A pasted card link, shown as a link preview." : built < 3 ? "" : f.kind === "done" ? `All ${blocks.length} steps done.` : "The card is ready.";

  const parts = [
    { name: "Title", value: <>{meta.title}</> },
    {
      name: `${blocks.length} steps`,
      value: (
        <ol className="l2p-blocks">
          {blocks.map((b) => (
            <li key={b.id}>{b.name}<span className="l2p-proj">{b.project.name}</span></li>
          ))}
        </ol>
      ),
    },
    { name: "Pill", value: <>Runs the chain call, one confirmation per step</> },
  ];

  return (
    <div ref={ref} className="l2p" data-built={built}>
      <div className="l2p-left">
        <div className="l2p-compose" role="group" aria-label="Example composer">
          <span className="l2p-avatar" aria-hidden="true">Y</span>
          <div className="min-w-0 flex-1">
            <p className="l2p-field">
              {DEMO_POST}{" "}
              <span className="l2p-url">{host}/b/…</span>
              <i className="l2p-caret" aria-hidden="true" />
            </p>
            <div className="l2p-bar" aria-hidden="true">
              <span className="l2p-pasted"><Icon name="copy" size={14} />Pasted</span>
              <span className="l2p-post">Post</span>
            </div>
          </div>
        </div>

        <div className="l2p-reads">
          <p className="l2p-reads-head">What the link carries</p>
          <ol className="l2p-parts">
            {parts.map((p, i) => (
              <li key={p.name} className="l2p-part" data-on={built > i || undefined}>
                <span className="l2p-tick" aria-hidden="true"><Icon name="check" size={12} /></span>
                <span className="l2p-part-name">{p.name}</span>
                <span className="l2p-part-value">{p.value}</span>
              </li>
            ))}
          </ol>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-ghost btn-sm" onClick={seq.replay}>
              Play again
            </button>
          </div>
        </div>
      </div>

      <div className="l2p-stage">
        <p className="l2p-label">{built === 0 ? "The link preview" : built < 3 ? "The card, from the link" : "The card"}</p>
        <div className="l2p-slot">
          <div className="l2p-unfurl" aria-hidden="true" data-on={built === 0}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a small static photograph */}
            <img className="l2p-unfurl-pic" src={`${CARD_PICTURES}/${cardKind(meta).picture}.jpg`} alt="" />
            <span className="l2p-unfurl-text">
              <span className="meta num">{host}</span>
              <span className="l2p-unfurl-title">{meta.title}</span>
              <span className="meta">{meta.description}</span>
            </span>
          </div>
          <div className="l2p-card" data-on={built > 0} data-press={f.kind === "press" || undefined} inert={built === 0}>
            <BakCard
              meta={meta}
              state={stateOf(f)}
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
        <p className="sr-only" aria-live="polite">{status}</p>
      </div>
    </div>
  );
}

function holdC(i: number): number {
  if (i === 0) return 1300;
  if (i <= 2) return 800;
  if (i === 3) return 1500;
  // From 4 on: the press, then each step executing and confirming.
  return i === 4 ? RUN_HOLD.press : i % 2 === 1 ? RUN_HOLD.executing : RUN_HOLD.pending;
}
