"use client";

import { useEffect, useRef } from "react";

/**
 * Shared hero container. With a fine pointer and motion allowed, it follows the pointer:
 * --px / --py (−1…1 from the centre) drive the photograph's parallax and the fan's tilt in CSS,
 * written at most once per frame. Touch, keyboard and reduced motion get the still hero.
 */
export function HeroStage({ children, className = "hero" }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0;
    let x = 0;
    let y = 0;
    const write = () => {
      raf = 0;
      el.style.setProperty("--px", x.toFixed(3));
      el.style.setProperty("--py", y.toFixed(3));
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(write); };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !fine.matches || still.matches) return;
      const r = el.getBoundingClientRect();
      x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
      y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / Math.min(r.height, window.innerHeight)) * 2 - 1));
      queue();
    };
    const leave = () => { x = 0; y = 0; queue(); };
    el.addEventListener("pointermove", move, { passive: true });
    el.addEventListener("pointerleave", leave);
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  return <div ref={ref} className={className} data-stage="">{children}</div>;
}
