"use client";

import "./LinkToCardA.css";
import { BakCard, cardKind } from "@jebi/ui";
import { MOI_POINTS } from "@jebi/core";
import { CARD_PICTURES } from "../RunnableCard";
import { useInView, useReducedMotion } from "./motion";
import type { LandingBlock } from "./preview";
import { DEMO_POST, RUN_HOLD, runFrames, stageOf, stateOf, useDemoMeta, useSequence, type RunFrame } from "./l2cDemo";

/**
 * Variation A, "In the timeline": the demo sits in a mock X timeline. The post's card link first
 * shows as an ordinary link preview, then opens into the card in the same place of the same post,
 * and runs. The neighbouring posts stay as they are, so the eye sees what changed: only the preview.
 */

type Frame = { kind: "link" } | { kind: "card" } | RunFrame;

const CAPTIONS = [
  { title: "A link, as it posts", body: "Until it opens, a card link looks like any link: a picture, a title, the address." },
  { title: "The same post, now a card", body: "On X, with the JEBI extension, the link opens into the card right in the timeline." },
  { title: "Run from the timeline", body: "A follower presses the pill and confirms in their wallet. Each step of the chain call fills in." },
];

export function LinkToCardA({ blocks, host }: { blocks: LandingBlock[]; host: string }) {
  const frames: Frame[] = [{ kind: "link" }, { kind: "card" }, ...runFrames(blocks.length)];
  const reduced = useReducedMotion();
  const [ref, inView] = useInView<HTMLDivElement>({ threshold: 0.4 });
  const seq = useSequence(frames.length, holdA, { start: inView, reduced, rest: 1 });
  const f = frames[seq.i] ?? frames[0];
  const meta = useDemoMeta(blocks, stageOf(f, blocks.length));
  const cap = f.kind === "link" ? 0 : f.kind === "card" ? 1 : 2;
  const opened = f.kind !== "link";
  const status = f.kind === "link" ? "A post with a card link, shown as a link preview." : f.kind === "card" ? "The link opened into the card." : f.kind === "done" ? `All ${blocks.length} steps done.` : "";

  return (
    <div ref={ref} className="l2a" data-frame={f.kind}>
      <div className="l2a-feed" aria-label="Example timeline" role="group">
        <div className="l2a-tabs" aria-hidden="true"><span data-on="">For you</span><span>Following</span></div>
        <NeighbourPost initial="M" name="Mina" handle="mina" when="2h" text="GIWA testnet faucet is back up, if you were waiting." />
        <article className="l2a-post" aria-label="Example post">
          <span className="l2a-avatar" aria-hidden="true">Y</span>
          <div className="min-w-0 flex-1">
            <p className="l2a-byline"><span className="l2a-name">You</span><span>@you</span><span>now</span></p>
            <p className="l2a-text">
              {DEMO_POST}{" "}
              <span className="l2a-link">{host}/b/…</span>
            </p>
            <div className="l2a-slot">
              <div className="l2a-unfurl" aria-hidden="true" data-on={!opened}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a small static photograph */}
                <img className="l2a-unfurl-pic" src={`${CARD_PICTURES}/${cardKind(meta).picture}.jpg`} alt="" />
                <span className="l2a-unfurl-text">
                  <span className="l2a-unfurl-host">From {host}</span>
                  <span className="l2a-unfurl-title">{meta.title}</span>
                </span>
              </div>
              <div className="l2a-card" data-on={opened} data-press={f.kind === "press" || undefined} inert={!opened}>
                <BakCard
                  meta={meta}
                  state={stateOf(f)}
                  onExecute={() => {}}
                  onRetry={() => {}}
                  variant="compact"
                  pictureBase={CARD_PICTURES}
                  preview
                  inert
                  lazy
                  creatorName="you"
                  points={f.kind === "done" ? MOI_POINTS.execute : undefined}
                />
              </div>
            </div>
            <p className="l2a-counts" aria-hidden="true"><span>4 replies</span><span>12 reposts</span><span>48 likes</span></p>
          </div>
        </article>
        <NeighbourPost last initial="J" name="Jun" handle="jun_eth" when="3h" text="Wrapped my first WETH on GIWA. Took ten seconds." />
      </div>

      <div className="l2a-side">
        <div className="l2a-captions">
          {CAPTIONS.map((c, i) => (
            <div key={c.title} className="l2a-caption" data-on={cap === i} aria-hidden={cap !== i}>
              <h3 className="l2a-caption-title">{c.title}</h3>
              <p className="l2a-caption-body">{c.body}</p>
            </div>
          ))}
        </div>
        <div className="l2a-row">
          <div className="l2a-controls" role="group" aria-label="Show a moment">
            {["Link preview", "Card", "Run"].map((label, i) => (
              <button
                key={label}
                type="button"
                className="l2a-seg"
                aria-pressed={cap === i}
                onClick={() => {
                  if (i < 2) seq.jump(i);
                  else if (!(seq.playing && cap === 2)) seq.playFrom(2);
                }}
              >
                <span className="step-num">{String(i + 1).padStart(2, "0")}</span>
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-ghost btn-sm l2a-replay" onClick={seq.replay}>
            Play again
          </button>
        </div>
        <p className="sr-only" aria-live="polite">{status}</p>
      </div>
    </div>
  );
}

function holdA(i: number): number {
  if (i === 0) return 1600;
  if (i === 1) return 1800;
  // Frames from 2 on are the run: press, then each step executing and confirming.
  return i === 2 ? RUN_HOLD.press : i % 2 === 1 ? RUN_HOLD.executing : RUN_HOLD.pending;
}

function NeighbourPost({ initial, name, handle, when, text, last }: { initial: string; name: string; handle: string; when: string; text: string; last?: boolean }) {
  return (
    <div className={`l2a-post l2a-post--dim${last ? " l2a-post--after" : ""}`} aria-hidden="true">
      <span className="l2a-avatar">{initial}</span>
      <div className="min-w-0 flex-1">
        <p className="l2a-byline"><span className="l2a-name">{name}</span><span>@{handle}</span><span>{when}</span></p>
        <p className="l2a-text">{text}</p>
      </div>
    </div>
  );
}
