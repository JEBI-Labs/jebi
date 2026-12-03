"use client";

import { useEffect } from "react";

/**
 * Plays the home page's illustrations only while they are on screen. Every `[data-fx]` element
 * gets `data-fx-state`: "ready" (animations applied but paused on their first frame), "run" (in
 * view and the tab visible) or "hold" (scrolled away or tab hidden: paused where it is). The CSS
 * reads the state through `--fx-play`. `data-fx="once"` marks motion that plays once and is not
 * paused after it has started. Without JavaScript or with reduced motion no state is set,
 * and the illustrations show their final frame with no motion.
 */
export function FxStage() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const els = [...document.querySelectorAll<HTMLElement>("[data-fx]")];
    const visible = new Map<Element, boolean>();
    for (const el of els) el.dataset.fxState = "ready";
    const apply = () => {
      for (const el of els) {
        if (visible.get(el) && !document.hidden) el.dataset.fxState = "run";
        // One-shot motion (data-fx="once") is never paused once started: it simply finishes.
        else if (el.dataset.fxState === "run" && el.dataset.fx !== "once") el.dataset.fxState = "hold";
      }
    };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) visible.set(e.target, e.isIntersecting);
      apply();
    }, { threshold: 0.5 });
    els.forEach((el) => io.observe(el));
    document.addEventListener("visibilitychange", apply);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", apply);
      for (const el of els) delete el.dataset.fxState;
    };
  }, []);
  return null;
}
