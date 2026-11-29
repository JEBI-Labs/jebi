"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/**
 * Page-wide details of the landing page:
 *  - a thin reading-progress bar under the top edge (scroll-driven CSS where supported, else one
 *    rAF-throttled scroll listener; hidden with reduced motion);
 *  - the soft highlight that follows a fine pointer over `.spot` panels (--mx / --my);
 *  - a "Browse cards / Compose a card" bar once the hero has scrolled away, gone again near the footer.
 */
export function PageFx() {
  const bar = useRef<HTMLDivElement>(null);
  const [showDock, setShowDock] = useState(false);

  // Reading progress.
  useEffect(() => {
    const el = bar.current;
    if (!el || CSS.supports?.("animation-timeline: scroll()")) return;
    let raf = 0;
    const write = () => {
      raf = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      el.style.transform = `scaleX(${max > 0 ? Math.min(1, window.scrollY / max) : 0})`;
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(write); };
    write();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // Pointer highlight on .spot panels: one delegated listener.
  useEffect(() => {
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    if (!fine.matches) return;
    let raf = 0;
    let target: HTMLElement | null = null;
    let x = 0;
    let y = 0;
    const write = () => {
      raf = 0;
      if (!target) return;
      target.style.setProperty("--mx", `${x}px`);
      target.style.setProperty("--my", `${y}px`);
    };
    const move = (e: PointerEvent) => {
      const spot = (e.target as Element | null)?.closest?.<HTMLElement>(".spot") ?? null;
      if (!spot) return;
      const r = spot.getBoundingClientRect();
      target = spot;
      x = Math.round(e.clientX - r.left);
      y = Math.round(e.clientY - r.top);
      if (!raf) raf = requestAnimationFrame(write);
    };
    document.addEventListener("pointermove", move, { passive: true });
    return () => {
      document.removeEventListener("pointermove", move);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // The dock: after the hero, before the footer.
  useEffect(() => {
    const hero = document.querySelector(".hero");
    const foot = document.querySelector("footer");
    if (!hero || !("IntersectionObserver" in window)) return;
    // Hidden while the hero, the closing call to action or the footer is on screen.
    const cta = document.getElementById("cta-panel");
    const blockers = [hero, cta, foot].filter((el): el is Element => !!el);
    const visible = new Map<Element, boolean>(blockers.map((el) => [el, el === hero]));
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) visible.set(e.target, e.isIntersecting);
      setShowDock(![...visible.values()].some(Boolean));
    }, { rootMargin: "0px 0px -35% 0px" });
    blockers.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <>
      <div ref={bar} className="read-progress" aria-hidden="true" />
      <div className="dock" data-on={showDock || undefined} inert={!showDock}>
        <Link href="/explore" className="btn btn-quiet btn-sm">Browse cards</Link>
        <Link href="/compose" className="btn btn-light btn-sm">Compose a card</Link>
      </div>
    </>
  );
}
