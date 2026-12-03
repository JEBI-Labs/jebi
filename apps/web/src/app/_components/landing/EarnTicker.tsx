"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** What the still shows without JavaScript or with reduced motion: twelve example runs, no motion. */
const FINAL_RUNS = 12;
/** One example run every 2.8 s: slow enough to read each figure. */
const EVERY_MS = 2800;
/** The first run comes this long after the still's own start (its --fx-delay: the four stills start
 * 0.6 s apart side by side, together when they are stacked on a phone). */
const FIRST_MS = 400;

const eth = (micro: number) => (micro / 1e6).toFixed(6);

/**
 * The creator's side of the "creators earn" still: each example run adds the creator's share of a
 * 0.01 ETH run under the live commission terms (`cutMicro`, millionths of an ETH, computed on the
 * server) and MOI_POINTS.creatorExecute. It counts only while its cell is on screen and the tab is
 * visible (FxStage sets `data-fx-state` on the still), keeps piling up for as long as it is
 * watched, and starts again from 0 after the still has fully left the viewport. Everything is labelled as an example in the still.
 */
export function EarnTicker({ cutMicro, points }: { cutMicro: number | null; points: number }) {
  const root = useRef<HTMLDivElement>(null);
  const feed = useRef<HTMLUListElement>(null);
  const [runs, setRuns] = useState<number | null>(null);
  const shown = runs ?? FINAL_RUNS;

  useEffect(() => {
    const host = root.current?.closest<HTMLElement>("[data-fx]");
    if (!host) return;
    let timer = 0;
    let started = false;
    const sync = () => {
      const state = host.dataset.fxState;
      if (!state) return; // reduced motion or no observer: the final frame stays
      // "ready": first visit, or rewound after the still fully left the viewport: start from 0 again.
      if (state === "ready") {
        window.clearTimeout(timer);
        timer = 0;
        started = false;
        setRuns(0);
        return;
      }
      const on = state === "run";
      if (on && !timer) {
        const tick = () => {
          setRuns((r) => (r ?? 0) + 1);
          timer = window.setTimeout(tick, EVERY_MS);
        };
        const delay = parseFloat(getComputedStyle(host).getPropertyValue("--fx-delay")) || 0;
        timer = window.setTimeout(tick, started ? EVERY_MS / 2 : FIRST_MS + delay * 1000);
        started = true;
      } else if (!on && timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
    };
    const mo = new MutationObserver(sync);
    mo.observe(host, { attributes: true, attributeFilter: ["data-fx-state"] });
    queueMicrotask(sync);
    return () => {
      mo.disconnect();
      window.clearTimeout(timer);
    };
  }, []);

  // A new run slides in at the top of the list and pushes the others down (transform and opacity).
  useLayoutEffect(() => {
    const ul = feed.current;
    const first = ul?.firstElementChild as HTMLElement | null;
    if (!ul || !first || !runs) return;
    const h = first.offsetHeight;
    ul.animate([{ transform: `translateY(${-h}px)` }, { transform: "none" }], { duration: 520, easing: "cubic-bezier(.22,1,.36,1)" });
    first.animate([{ opacity: 0, filter: "blur(3px)" }, { opacity: 1, filter: "blur(0)" }], { duration: 420, easing: "cubic-bezier(.22,1,.36,1)" });
  }, [runs]);

  const rows: number[] = [];
  for (let n = shown; n > Math.max(0, shown - 4); n--) rows.push(n);

  return (
    <div ref={root} className="fx4-body" data-cut={cutMicro ?? undefined} data-points={points}>
      <div className="fx4-total">
        {cutMicro ? (
          <><span className="fx4-fig">{eth(shown * cutMicro)}</span><span className="fx4-unit">ETH</span></>
        ) : (
          <><span className="fx4-fig">{(shown * points).toLocaleString("en-US")}</span><span className="fx4-unit">MOI</span></>
        )}
      </div>
      <div className="fx4-sub">
        <span className="fx4-runs">{shown} {shown === 1 ? "run" : "runs"}</span>
        {cutMicro ? <><span aria-hidden="true">·</span><span className="fx4-moi">+{(shown * points).toLocaleString("en-US")} MOI</span></> : null}
      </div>
      <ul ref={feed} className="fx4-feed">
        {rows.map((n) => (
          <li key={n} className="fx4-row">
            <span>Someone ran your card</span>
            <span className="fx4-plus">{cutMicro ? `+${eth(cutMicro)}` : `+${points} MOI`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
