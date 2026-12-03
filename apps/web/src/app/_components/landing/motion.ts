"use client";

import { useEffect, useRef, useState } from "react";

const REDUCE = "(prefers-reduced-motion: reduce)";

/**
 * Whether the element has scrolled into view. `once` (the default) stops watching after the first
 * time, so below-the-fold work (fetches, timers) starts once and only when it is needed.
 */
export function useInView<T extends Element>(opts: { rootMargin?: string; threshold?: number; once?: boolean } = {}) {
  const { rootMargin = "0px", threshold = 0, once = true } = opts;
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setInView(true);
          if (once) io.disconnect();
        } else if (!once) setInView(false);
      },
      { rootMargin, threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [rootMargin, threshold, once]);
  return [ref, inView] as const;
}

/**
 * Arrival: a section's motion starts only once it is well inside the visible viewport (not when its
 * first pixels show), and it is "used up" only until the section has fully left the viewport; the
 * next time it is reached it plays again.
 */
export function wellInside(r: DOMRect, vh: number): boolean {
  const visible = Math.min(r.bottom, vh) - Math.max(r.top, 0);
  return visible >= 0.75 * Math.min(r.height, vh) && r.top <= vh * 0.8 && r.bottom >= vh * 0.2;
}

export function fullyOut(r: DOMRect, vh: number): boolean {
  return r.bottom <= 0 || r.top >= vh;
}

type Watch = { el: Element; arrived: boolean; cb: (arrived: boolean) => void };
const watches = new Set<Watch>();
let raf = 0;
let io: IntersectionObserver | null = null;

function check() {
  raf = 0;
  const vh = window.innerHeight;
  for (const w of watches) {
    const r = w.el.getBoundingClientRect();
    if (!w.arrived && r.height > 0 && wellInside(r, vh)) { w.arrived = true; w.cb(true); }
    else if (w.arrived && fullyOut(r, vh)) { w.arrived = false; w.cb(false); }
  }
}
const schedule = () => { if (!raf) raf = requestAnimationFrame(check); };

/**
 * Calls `cb(true)` when `el` is well inside the viewport and `cb(false)` once it has fully left it.
 * One scroll/resize listener for every watched element; an IntersectionObserver also wakes the check
 * when the layout moves without a scroll (data loading above).
 */
export function watchArrival(el: Element, cb: (arrived: boolean) => void): () => void {
  const w: Watch = { el, arrived: false, cb };
  if (watches.size === 0) {
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    io = new IntersectionObserver(schedule, { threshold: [0, 0.25, 0.5, 0.75, 1] });
  }
  watches.add(w);
  io?.observe(el);
  schedule();
  return () => {
    watches.delete(w);
    io?.unobserve(el);
    if (watches.size === 0) {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      io?.disconnect();
      io = null;
    }
  };
}

/** Whether the element has arrived (see watchArrival). Stays true until it has fully left. */
export function useArrival<T extends Element>() {
  const ref = useRef<T>(null);
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return watchArrival(el, setArrived);
  }, []);
  return [ref, arrived] as const;
}

/**
 * A figure that counts up from 0 to `target` (ease-out) each time `play` turns true, and drops back
 * to 0, unseen, when it turns false. With reduced motion it shows `target` at once.
 */
export function useCountUp(target: number, play: boolean, duration = 1800): number {
  const [value, setValue] = useState(0);
  const current = useRef(0);
  useEffect(() => {
    const reduce = window.matchMedia(REDUCE).matches;
    const to = play || reduce ? target : 0;
    const from = current.current;
    if (from === to) return;
    const ms = reduce || !play ? 0 : duration;
    let id = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = ms === 0 ? 1 : Math.min(1, (now - t0) / ms);
      const v = from + (to - from) * (1 - Math.pow(1 - p, 3));
      current.current = v;
      setValue(v);
      if (p < 1) id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [target, play, duration]);
  return value;
}
