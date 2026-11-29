"use client";

import { useLayoutEffect, useRef, useState } from "react";

/** A view switch: radio group with an indicator that slides to the chosen segment. */
export function Segmented<T extends string>({
  value, onChange, options, label,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: React.ReactNode; title?: string }[];
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  const index = options.findIndex((o) => o.value === value);

  useLayoutEffect(() => {
    const root = ref.current;
    const btn = root?.querySelectorAll<HTMLButtonElement>("button")[index];
    if (!root || !btn) return;
    const measure = () => setThumb({ x: btn.offsetLeft, w: btn.offsetWidth });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    return () => ro.disconnect();
  }, [index]);

  function onKey(e: React.KeyboardEvent) {
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const next = options[(index + d + options.length) % options.length];
    onChange(next.value);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLButtonElement>('button[aria-checked="true"]')?.focus());
  }

  return (
    <div className="segmented" role="radiogroup" aria-label={label} ref={ref} onKeyDown={onKey}>
      {thumb && <span className="segmented-thumb" aria-hidden="true" style={{ width: thumb.w, transform: `translateX(${thumb.x}px)` }} />}
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          title={o.title}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Text tabs with an underline that slides to the selected tab. */
export function Tabs<T extends string>({
  value, onChange, options, label,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState<{ x: number; w: number } | null>(null);
  const index = Math.max(0, options.findIndex((o) => o.value === value));

  useLayoutEffect(() => {
    const btn = ref.current?.querySelectorAll<HTMLButtonElement>("button")[index];
    if (!btn) return;
    setLine({ x: btn.offsetLeft + 12, w: btn.offsetWidth - 24 });
    btn.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [index, options.length]);

  function onKey(e: React.KeyboardEvent) {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(options[(index + d + options.length) % options.length].value);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLButtonElement>('button[aria-selected="true"]')?.focus());
  }

  return (
    <div className="tabs" role="tablist" aria-label={label} ref={ref} onKeyDown={onKey}>
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={o.value === value} tabIndex={o.value === value ? 0 : -1} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
      {line && <span className="tabs-line" aria-hidden="true" style={{ width: line.w, transform: `translateX(${line.x}px)` }} />}
    </div>
  );
}
