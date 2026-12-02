"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { BakState } from "@jebi/ui";
import { previewMeta, type LandingBlock } from "./preview";

/**
 * What the "A link becomes a card" variations (LinkToCardA/B/C) share: the demo card's copy, its
 * preview metadata, the run of a chain call as timed frames, and a player that steps through
 * frames once. Nothing is built, signed or sent.
 */

export const DEMO_TITLE = "Mint, wrap, tip";
export const DEMO_DESCRIPTION = "Mint a GOURD, wrap ETH into WETH, then tip the creator. Three verified blocks, one card.";
export const DEMO_POST = "Mint a GOURD, wrap some ETH and tip me, in one card:";

/** The pill pressed, then each step executing and confirming, then done. */
export type RunFrame = { kind: "press" } | { kind: "run"; stage: number; sub: "executing" | "pending" } | { kind: "done" };

export function runFrames(steps: number): RunFrame[] {
  const out: RunFrame[] = [{ kind: "press" }];
  for (let s = 0; s < steps; s++) out.push({ kind: "run", stage: s, sub: "executing" }, { kind: "run", stage: s, sub: "pending" });
  out.push({ kind: "done" });
  return out;
}

export const RUN_HOLD = { press: 240, executing: 520, pending: 680 } as const;

export function runHold(f: RunFrame): number {
  return f.kind === "press" ? RUN_HOLD.press : f.kind === "run" ? RUN_HOLD[f.sub] : 0;
}

/** The card's state for a frame; anything before the press is idle. */
export function stateOf(f: { kind: string; sub?: string }): BakState {
  if (f.kind === "run") return f.sub === "executing" ? { phase: "executing" } : { phase: "pending", txHash: "" };
  if (f.kind === "done") return { phase: "success", txHash: "" };
  return { phase: "idle" };
}

export function stageOf(f: { kind: string; stage?: number }, steps: number): number {
  return f.kind === "run" ? f.stage ?? 0 : f.kind === "done" ? steps - 1 : 0;
}

export function useDemoMeta(blocks: LandingBlock[], stage: number) {
  return useMemo(() => previewMeta(blocks, { stage, title: DEMO_TITLE, description: DEMO_DESCRIPTION }), [blocks, stage]);
}

/**
 * Steps through `count` frames once, starting when `start` turns true (the section is in view),
 * each frame held for `hold(i)` ms; it stops on the last frame, it never loops. With reduced motion
 * it rests on `rest` and never plays by itself. `replay` plays from the top; `jump` shows one frame.
 */
export function useSequence(count: number, hold: (i: number) => number, opts: { start: boolean; reduced: boolean; rest: number }) {
  const [picked, setPicked] = useState<number | null>(null);
  const [playing, setPlaying] = useState<boolean | null>(null);
  const play = playing ?? (opts.start && !opts.reduced);
  const i = picked ?? (opts.reduced ? opts.rest : 0);

  useEffect(() => {
    if (!play || i >= count - 1) return;
    const t = window.setTimeout(() => setPicked(i + 1), hold(i));
    return () => window.clearTimeout(t);
  }, [play, i, count, hold]);

  const replay = useCallback(() => {
    setPicked(0);
    setPlaying(true);
  }, []);
  const jump = useCallback((k: number) => {
    setPicked(k);
    setPlaying(false);
  }, []);
  /** Play on from frame k (used by "Run it" from a resting card). */
  const playFrom = useCallback((k: number) => {
    setPicked(k);
    setPlaying(true);
  }, []);

  return { i, playing: play && i < count - 1, replay, jump, playFrom };
}
