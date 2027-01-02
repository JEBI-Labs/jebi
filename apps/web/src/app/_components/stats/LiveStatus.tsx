"use client";

import { useEffect, useState } from "react";
import { Icon } from "../ui/Icon";
import { ago, fmtDateTime, fmtInt, type StatsSource } from "../../_lib/stats-client";

/** Re-renders every `ms` while the tab is visible (for "Updated 12s ago"). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let t: ReturnType<typeof setInterval> | undefined;
    const start = () => { if (!t) t = setInterval(() => setNow(Date.now()), ms); };
    const stop = () => { if (t) { clearInterval(t); t = undefined; } };
    const on = () => { if (document.hidden) stop(); else { setNow(Date.now()); start(); } };
    on();
    document.addEventListener("visibilitychange", on);
    return () => { stop(); document.removeEventListener("visibilitychange", on); };
  }, [ms]);
  return now;
}

/**
 * "Updated 12s ago · block 42,627,263" with a refresh button. The time is when the server last read
 * the chain, not when this tab fetched.
 */
export function LiveStatus({ source, fetching, onRefresh, failed }: { source?: StatsSource; fetching: boolean; onRefresh: () => unknown; failed?: boolean }) {
  const now = useNow();
  // Busy only when someone asked: the button stays still while the page polls by itself.
  const [asked, setAsked] = useState(false);
  const busy = asked && fetching;
  const refresh = async () => {
    setAsked(true);
    try { await onRefresh(); } finally { setAsked(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="live-status">
      <p className="live text-[14px]" aria-live="off">
        <span className="lamp" data-state={failed ? "down" : !source ? undefined : source.stale ? "stale" : "live"} aria-hidden="true" />
        {source ? (
          <span>
            Updated <time dateTime={source.asOf} title={fmtDateTime(source.asOf)} data-testid="updated-ago">{ago(source.asOf, now)}</time>
            {source.scannedTo !== null && <span className="text-text-subtle"> · block <span className="num">{fmtInt(source.scannedTo)}</span></span>}
          </span>
        ) : <span>{failed ? "Could not load" : "Loading…"}</span>}
        {source && (failed || source.stale) && <span className={failed ? "text-danger" : "text-warning"}>{failed ? "Refresh failed" : "Delayed"}</span>}
      </p>
      <button type="button" className="btn btn-quiet btn-sm btn-touch" onClick={refresh} disabled={busy || (fetching && !source)} aria-busy={busy || undefined}>
        {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="refresh" size={14} />}
        {busy ? "Refreshing…" : "Refresh"}
      </button>
    </div>
  );
}

/** Asks again after a failed load, and says so while it does. */
export function RetryButton({ busy, onClick, className = "" }: { busy: boolean; onClick: () => unknown; className?: string }) {
  return (
    <button type="button" className={`btn btn-quiet btn-sm btn-touch ${className}`} onClick={onClick} disabled={busy} aria-busy={busy || undefined}>
      {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="refresh" size={14} />}
      {busy ? "Trying…" : "Retry"}
    </button>
  );
}

/** What is wrong with the data, in words: an old chain read, no router, or a failed refresh. */
export function SourceNotes({ source, refreshFailed }: { source?: StatsSource; refreshFailed?: boolean }) {
  if (!source) return null;
  const notes: string[] = [];
  if (source.problem === "rpc") notes.push(source.stale
    ? `GIWA Sepolia did not answer. Router figures are from ${fmtDateTime(source.asOf)}.`
    : "GIWA Sepolia did not answer, so router events could not be read yet. Only verified runs are shown.");
  if (source.problem === "off") notes.push("This server has no JebiRouter configured, so only verified runs are counted and no amounts are measured.");
  if (source.problem === "unscannable") notes.push("This server's JebiRouter has no known deployment block (JEBI_STATS_FROM_BLOCK), so its events are not read.");
  if (refreshFailed) notes.push("The last refresh failed. These figures are the latest this page received.");
  if (!notes.length) return null;
  return (
    <div className="callout callout-warn mt-4" role="status">
      <Icon name="warn" />
      <span>{notes.join(" ")}</span>
    </div>
  );
}
