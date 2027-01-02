"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

/** Twelve 50 ms steps and the last item's own 420 ms. */
const DONE_MS = 1100;

/**
 * Plays `.stagger` on a list once: when its items are ready and it is on screen. The class then goes
 * away, because a row that is moved (a sort, a poll that changes the order) would play it again.
 * `settle` ends it early, for a sort while the rows are still arriving.
 */
export function useArrival<T extends HTMLElement>(ready: boolean) {
  const ref = useRef<T>(null);
  const settle = useCallback(() => ref.current?.classList.remove("stagger"), []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!ready || !el || !("IntersectionObserver" in window)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const play = () => {
      el.classList.add("stagger");
      timer = setTimeout(settle, DONE_MS);
    };
    const r = el.getBoundingClientRect();
    let io: IntersectionObserver | undefined;
    if (r.height > 0 && r.top < window.innerHeight && r.bottom > 0) play();
    else {
      io = new IntersectionObserver(([e]) => {
        if (!e.isIntersecting) return;
        io?.disconnect();
        play();
      });
      io.observe(el);
    }
    return () => {
      io?.disconnect();
      clearTimeout(timer);
      settle();
    };
  }, [ready, settle]);
  return [ref, settle] as const;
}
