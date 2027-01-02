"use client";

import { useEffect } from "react";

const PRESSABLE = ".btn, .wallet-row, .menu-item, .filter-chip, .select-trigger, .toast-action, .jebi-bak__button";

/**
 * The press ripple of every button: one listener, which plays a circle from the touched point on the
 * control's ::before (motion.css). Nothing is added to the page, so React's tree stays its own.
 */
export function PressFx() {
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const down = (e: PointerEvent) => {
      if (reduce.matches || e.button !== 0) return;
      const el = (e.target as Element | null)?.closest?.<HTMLElement>(PRESSABLE);
      if (!el || el.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]')) return;
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      // Far enough to reach the corner opposite the touch.
      const end = Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y));
      el.animate(
        [
          { clipPath: `circle(0px at ${x}px ${y}px)`, opacity: 0.55 },
          { clipPath: `circle(${end}px at ${x}px ${y}px)`, opacity: 0.34, offset: 0.6 },
          { clipPath: `circle(${end}px at ${x}px ${y}px)`, opacity: 0 },
        ],
        { duration: 520, easing: "cubic-bezier(.22,1,.36,1)", pseudoElement: "::before" },
      );
    };
    document.addEventListener("pointerdown", down, { passive: true });
    return () => document.removeEventListener("pointerdown", down);
  }, []);
  return null;
}
