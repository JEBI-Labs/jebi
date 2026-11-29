"use client";

import { useEffect, useState } from "react";
import { CopyButton } from "../../_components/CopyButton";

/** A code block with a copy button. */
export function Code({ code, label, copy = true }: { code: string; label?: string; copy?: boolean }) {
  return (
    <div className="api-code">
      {(label || copy) && (
        <div className="api-code-bar">
          <span className="label">{label}</span>
          {copy && <CopyButton value={code} label="Copy" toastTitle="Copied" className="api-copy" />}
        </div>
      )}
      <pre tabIndex={0}><code>{code}</code></pre>
    </div>
  );
}

/**
 * Calls a GET endpoint of this site from the browser and shows the JSON. `{shortId}` in the path
 * is filled with the newest published card first, so the example always points at a real card.
 */
export function TryIt({ path }: { path: string }) {
  const [state, setState] = useState<{ status: "idle" | "busy" | "done" | "error"; url?: string; code?: number; body?: string; ms?: number }>({ status: "idle" });

  async function run() {
    setState({ status: "busy" });
    const t0 = performance.now();
    try {
      let url = path;
      if (url.includes("{shortId}")) {
        const r = await fetch("/api/cards?limit=1");
        const first = (await r.json())?.items?.[0]?.shortId as string | undefined;
        if (!first) throw new Error("No card has been published yet.");
        url = url.replace("{shortId}", encodeURIComponent(first));
      }
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      const text = await res.text();
      let body = text;
      try { body = JSON.stringify(JSON.parse(text), null, 2); } catch { /* not JSON: show it as is */ }
      if (body.length > 6000) body = `${body.slice(0, 6000)}\n…`;
      setState({ status: "done", url, code: res.status, body, ms: Math.round(performance.now() - t0) });
    } catch (e) {
      setState({ status: "error", body: (e as Error).message || "The request failed." });
    }
  }

  return (
    <div className="api-try">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-light btn-sm" onClick={run} disabled={state.status === "busy"} aria-busy={state.status === "busy" || undefined}>
          {state.status === "busy" ? <span className="spinner" aria-hidden="true" /> : null}
          Try it
        </button>
        <span className="num truncate text-[13px] text-text-subtle">GET {state.url ?? path}</span>
      </div>
      <div aria-live="polite">
        {state.status === "done" && (
          <div className="mt-3">
            <p className="meta mb-2">
              <span><b className={state.code! < 400 ? "ok" : "warn"}>{state.code}</b></span>
              <span className="num">{state.ms} ms</span>
              <span>Live response from this site</span>
            </p>
            <Code code={state.body!} copy={false} />
          </div>
        )}
        {state.status === "error" && <p className="mt-3 text-[14px] text-danger">{state.body}</p>}
      </div>
    </div>
  );
}

/** The section list: sticky beside the reference on wide screens, a disclosure on phones. */
export function ApiNav({ items }: { items: Array<{ id: string; title: string; children: Array<{ id: string; title: string; method: string }> }> }) {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    const ids = items.flatMap((g) => [g.id, ...g.children.map((c) => c.id)]);
    const els = ids.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-90px 0px -70% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [items]);

  const list = (
    <ul className="api-nav-list">
      {items.map((g) => (
        <li key={g.id}>
          <a href={`#${g.id}`} className="api-nav-group" aria-current={active === g.id ? "location" : undefined}>{g.title}</a>
          <ul>
            {g.children.map((c) => (
              <li key={c.id}>
                <a href={`#${c.id}`} className="api-nav-item" aria-current={active === c.id ? "location" : undefined}>
                  <span className="api-nav-method" data-method={c.method}>{c.method}</span>
                  {c.title}
                </a>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <nav aria-label="API sections" className="api-nav hidden lg:block">
        <p className="label mb-3">On this page</p>
        {list}
      </nav>
      <details className="api-nav-phone lg:hidden" onClick={(e) => { if ((e.target as Element).closest("a")) e.currentTarget.open = false; }}>
        <summary>On this page</summary>
        <nav aria-label="API sections">{list}</nav>
      </details>
    </>
  );
}
