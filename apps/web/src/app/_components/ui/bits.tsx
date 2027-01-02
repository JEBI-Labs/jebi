"use client";

import { useEffect, useRef, useState } from "react";
import { shortAddress } from "../../_lib/site";
import { Icon } from "./Icon";
import { useToast } from "./Toast";

export function Tooltip({ label, children, align = "center", mono }: { label: string; children: React.ReactNode; align?: "center" | "start" | "end"; mono?: boolean }) {
  return (
    <span className="tip" data-align={align}>
      {children}
      <span role="tooltip" className={`tip-bubble${mono ? " num" : ""}`}>{label}</span>
    </span>
  );
}

/** An address, truncated the same way everywhere. Hover or focus shows it whole; click copies it. */
export function Address({ value, align = "start", href }: { value: string; align?: "center" | "start" | "end"; href?: string }) {
  const toast = useToast();
  const short = shortAddress(value);
  if (href) {
    return (
      <Tooltip label={value} align={align} mono>
        <a className="addr" href={href} target="_blank" rel="noopener noreferrer" aria-label={`${value}, open in the explorer`}>
          {short}
        </a>
      </Tooltip>
    );
  }
  return (
    <Tooltip label={value} align={align} mono>
      <button
        type="button"
        className="addr"
        aria-label={`Copy address ${value}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            toast({ title: "Address copied", tone: "success" });
          } catch {
            toast({ title: "Could not copy", body: value, tone: "error" });
          }
        }}
      >
        {short} <Icon name="copy" size={12} />
      </button>
    </Tooltip>
  );
}

/**
 * Counts from the previous value to the new one when a figure changes. `from` sets where the very
 * first count starts (e.g. 0 to count a figure up as it arrives); by default it shows the value as is.
 * The first count waits until the figure is on screen, so one further down the page is seen counting.
 */
export function CountUp({ value, className, from: start0 }: { value: number; className?: string; from?: number }) {
  const [shown, setShown] = useState(start0 ?? value);
  const from = useRef(start0 ?? value);
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(start0 === undefined);
  useEffect(() => {
    if (seen) return;
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) { queueMicrotask(() => setSeen(true)); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); setSeen(true); } });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => {
    const start = from.current;
    if (!seen || start === value) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const t0 = performance.now();
    const dur = still ? 1 : Math.min(900, 300 + Math.abs(value - start) * 20);
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 4);
      const v = Math.round(start + (value - start) * eased);
      from.current = v;
      setShown(v);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [seen, value]);
  return <span ref={ref} className={className}>{shown.toLocaleString("en-US")}</span>;
}

/**
 * A formatted decimal amount ("0.0001039") counted up from zero when it first appears, ending on
 * exactly the given text; later changes show at once. Reduced motion shows it as is.
 */
export function CountUpAmount({ text, className }: { text: string; className?: string }) {
  const [shown, setShown] = useState(text);
  const done = useRef(false);
  useEffect(() => {
    const target = Number(text.replace(/,/g, ""));
    const places = text.includes(".") ? text.split(".")[1].length : 0;
    if (done.current || !Number.isFinite(target) || target === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      done.current = true;
      setShown(text);
      return;
    }
    done.current = true;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / 900);
      setShown(p < 1 ? (target * (1 - Math.pow(1 - p, 4))).toFixed(places) : text);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text]);
  return <span className={className}>{shown}</span>;
}

/** Skeleton in the exact shape of the call card, so nothing jumps when the card arrives. */
export function CardSkeleton({ fill, label = "Loading card", index = 0 }: { fill?: boolean; label?: string; index?: number }) {
  return (
    <div className={`card-skel${fill ? " fill" : ""}`} style={{ "--i": index } as React.CSSProperties} role="status" aria-label={label}>
      <div className="flex items-center justify-between">
        <div className="skeleton pill" />
        <div className="skeleton h-9 w-9" style={{ borderRadius: "50%" }} />
      </div>
      <div className="body">
        <div className="skeleton h-7 w-4/5" />
        <div className="skeleton h-4 w-full" />
        <div className="skeleton h-4 w-3/5" />
        <div className="skeleton run" />
      </div>
    </div>
  );
}

export function RowsSkeleton({ rows = 4, label = "Loading", rowClass = "py-3" }: { rows?: number; label?: string; rowClass?: string }) {
  return (
    <div role="status" aria-label={label} className="row-list">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`flex items-center justify-between gap-4 ${rowClass}`} style={{ "--i": i } as React.CSSProperties}>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="skeleton h-4" style={{ width: `${48 + ((i * 17) % 30)}%` }} />
            <div className="skeleton h-3 w-1/3" />
          </div>
          <div className="skeleton h-4 w-12" />
        </div>
      ))}
    </div>
  );
}

export function useIsNarrow(query = "(max-width: 820px)"): boolean | null {
  const [narrow, setNarrow] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return narrow;
}
