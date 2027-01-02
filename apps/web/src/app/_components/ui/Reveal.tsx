"use client";

import { useEffect } from "react";

/**
 * Subtle scroll reveal for `.reveal` sections: a section below the fold rises in once, as it is
 * scrolled to. It only plays an animation (no attribute is changed, nothing is hidden up front),
 * so without JavaScript, with reduced motion, or for what is already on screen, content just shows.
 * With `data-stagger`, its direct children (and any `[data-stagger-item]`) rise in turn, once.
 */
export function Reveal() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const seen = new WeakSet<Element>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        const el = e.target as HTMLElement;
        const frames = [{ opacity: 0, transform: "translateY(16px)" }, { opacity: 1, transform: "none" }];
        // data-stagger: the children rise one after another instead of the section as a whole.
        const parts = el.hasAttribute("data-stagger") ? [...el.querySelectorAll<HTMLElement>(":scope > *, :scope [data-stagger-item]")] : [el];
        parts.forEach((part, i) => part.animate(frames, { duration: 600, delay: Math.min(i, 11) * 50, easing: "cubic-bezier(.22,1,.36,1)", fill: "backwards" }));
      }
    });
    const scan = () => {
      for (const el of document.querySelectorAll(".reveal")) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (el.getBoundingClientRect().top > window.innerHeight) io.observe(el);
      }
    };
    scan();
    const mo = new MutationObserver(scan);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, []);
  return null;
}
