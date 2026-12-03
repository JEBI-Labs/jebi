"use client";

import { useEffect } from "react";
import { watchArrival } from "./motion";

/**
 * Plays the home page's illustrations when they are reached. Every `[data-fx]` element gets
 * `data-fx-state`: "ready" (animations applied but paused on their first frame), "run" (well inside
 * the viewport and the tab visible) or "hold" (tab hidden: paused where it is). A still keeps
 * running until it has fully left the viewport; then it is rewound to "ready", so it plays from the
 * start the next time it is reached (nothing is used up by an early visit). The CSS reads the state
 * through `--fx-play`. Without JavaScript or with reduced motion no state is set, and the
 * illustrations show their final frame with no motion.
 */
export function FxStage() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const els = [...document.querySelectorAll<HTMLElement>("[data-fx]")];
    const arrived = new Map<Element, boolean>();
    for (const el of els) el.dataset.fxState = "ready";
    const apply = () => {
      for (const el of els) {
        if (!arrived.get(el)) continue;
        el.dataset.fxState = document.hidden ? "hold" : "run";
      }
    };
    // Rewind: drop the state so the CSS animations are removed, flush styles, then set "ready" so
    // they are created again on their first frame. The element is off screen, so nothing flashes.
    const rewind = (el: HTMLElement) => {
      delete el.dataset.fxState;
      void el.offsetWidth;
      el.dataset.fxState = "ready";
    };
    const stops = els.map((el) =>
      watchArrival(el, (on) => {
        arrived.set(el, on);
        if (on) apply();
        else rewind(el);
      }),
    );
    document.addEventListener("visibilitychange", apply);
    return () => {
      stops.forEach((stop) => stop());
      document.removeEventListener("visibilitychange", apply);
      for (const el of els) delete el.dataset.fxState;
    };
  }, []);
  return null;
}
