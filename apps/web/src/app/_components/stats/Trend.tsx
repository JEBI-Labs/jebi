"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { trendDays, type Trend } from "../../_lib/stats-client";

/**
 * Runs per UTC day as small bars, one series in the text colour, today emphasised. Each bar has a
 * native tooltip and the counts are also given as text for screen readers.
 */
export function Sparkline({ trend, width = 112, height = 28, label }: { trend: Trend; width?: number; height?: number; label: string }) {
  const max = Math.max(1, ...trend.counts);
  const n = trend.counts.length;
  const gap = 2;
  const bw = (width - gap * (n - 1)) / n;
  const days = trendDays(trend);
  const total = trend.counts.reduce((a, b) => a + b, 0);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}: ${total} runs in the last ${n} days`} className="spark">
      <line x1="0" x2={width} y1={height - 0.5} y2={height - 0.5} className="spark-base" />
      {trend.counts.map((c, i) => {
        const h = c === 0 ? 0 : Math.max(2, (c / max) * (height - 2));
        return (
          <rect key={i} x={i * (bw + gap)} y={height - h} width={bw} height={h} rx={Math.min(1.5, bw / 2)} className={i === n - 1 ? "spark-bar spark-today" : "spark-bar"}>
            <title>{`${days[i]}: ${c} ${c === 1 ? "run" : "runs"}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

/** The detail page's 14-day chart: bars with a hover/focus readout, honest minimal axes. */
export function TrendChart({ trend }: { trend: Trend }) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const days = trendDays(trend);
  const n = trend.counts.length;
  const max = Math.max(1, ...trend.counts);
  // Drawn in CSS pixels (the plot's measured width), so bars keep their width and corners.
  const plot = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 560, h: 144 });
  useLayoutEffect(() => {
    const el = plot.current;
    if (!el) return;
    const read = () => { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) setSize({ w: r.width, h: r.height }); };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Both axes in pixels: a page may let the plot grow taller than its default 144px.
  const W = size.w, pad = 4, H = size.h - pad;
  const slot = W / n;
  // Thin bars centred in their day's slot; the whole slot is the hover target.
  const bw = Math.min(18, slot * 0.6);
  /** A bar with rounded top corners and a square foot on the baseline. */
  const bar = (x: number, h: number) => {
    const r = Math.min(3, bw / 2, h);
    const y = H + pad - h;
    return `M${x},${H + pad}V${y + r}Q${x},${y} ${x + r},${y}H${x + bw - r}Q${x + bw},${y} ${x + bw},${y + r}V${H + pad}Z`;
  };
  const shown = hover ?? n - 1;
  return (
    <figure className="trend" aria-labelledby={`${id}-cap`}>
      <figcaption id={`${id}-cap`} className="flex items-baseline justify-between gap-4">
        <span className="label">Runs per day, last {n} days (UTC)</span>
        <span className="num whitespace-nowrap text-[13px] text-text-muted" aria-live="polite">{days[shown]}: {trend.counts[shown]} {trend.counts[shown] === 1 ? "run" : "runs"}</span>
      </figcaption>
      <div className="trend-plot mt-3">
        <span className="trend-max num" aria-hidden="true">{max}</span>
        <svg ref={plot} viewBox={`0 0 ${W} ${H + pad}`} preserveAspectRatio="none" className="trend-svg" aria-hidden="true" onMouseLeave={() => setHover(null)}>
          <line x1="0" x2={W} y1={pad} y2={pad} className="trend-grid" />
          <line x1="0" x2={W} y1={H + pad - 0.5} y2={H + pad - 0.5} className="spark-base" />
          {trend.counts.map((c, i) => {
            const h = c === 0 ? 0 : Math.max(3, (c / max) * H);
            return (
              <g key={i} onMouseEnter={() => setHover(i)} style={{ "--i": i } as React.CSSProperties}>
                <rect x={i * slot} y={0} width={slot} height={H + pad} fill="transparent" />
                {h > 0 && <path d={bar(i * slot + (slot - bw) / 2, h)} className={`spark-bar${i === shown ? " spark-today" : ""}`} />}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="mt-2 flex justify-between text-[12px] text-text-subtle" aria-hidden="true"><span>{days[0]}</span><span>Today</span></div>
      <table className="sr-only">
        <caption>Runs per day</caption>
        <tbody>{trend.counts.map((c, i) => <tr key={i}><th scope="row">{days[i]}</th><td>{c}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}
