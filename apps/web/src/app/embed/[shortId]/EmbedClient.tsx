"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { usePathname } from "next/navigation";
import type { CallGetResponse } from "@jebi/core";
import { RunnableCard } from "../../_components/RunnableCard";
import { EmbedContext, siteUrl, type Embed } from "../../_components/embed-context";
import { EMBED_PATH_RE } from "@/lib/embed-partners";
import { Icon, Seal } from "../../_components/ui/Icon";

export function embedOpenUrl(shortId: string | null, partner: string | null): string {
  if (!shortId) return siteUrl("/");
  return siteUrl(`/b/${shortId}${partner ? `?partner=${partner}` : ""}`);
}

/**
 * The card inside a partner's iframe: the compact card with its block trust, and a footer that
 * always names jebi.app, the creator's Dojang status and the way out to the card's own page.
 */
export function EmbedClient({ meta, shortId, partner, sponsor }: {
  meta: CallGetResponse;
  shortId: string;
  partner: string | null;
  sponsor: boolean;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLElement>(null);
  const gate = useVisibilityGate(cardRef, footRef);
  const openUrl = embedOpenUrl(shortId, partner);
  const value = useMemo<Embed>(
    () => ({ embedded: true, partner, sponsor, gateOpen: gate.open, gateOpenedAt: gate.at, openUrl }),
    [gate.at, gate.open, openUrl, partner, sponsor],
  );
  return (
    <EmbedContext.Provider value={value}>
      <section className="em-surface" aria-label={`JEBI card: ${meta.title}`} data-gate={gate.open ? "open" : "closed"}>
        <h1 className="sr-only">{meta.title}</h1>
        <div ref={cardRef} className="em-card">
          <RunnableCard meta={meta} variant="compact" trust openLink={false} />
        </div>
        <EmbedFooter ref={footRef} openUrl={openUrl} verified={meta.creator.dojang.verified} />
      </section>
    </EmbedContext.Provider>
  );
}

function EmbedFooter({ ref, openUrl, verified }: { ref?: RefObject<HTMLElement | null>; openUrl: string; verified: boolean }) {
  return (
    // One row: the mark, where this card comes from and who made it, and an icon link to its page.
    // The run button stays the only text call to action.
    <footer ref={ref} className="em-foot" data-testid="embed-footer">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="em-mark" src="/logo/jebi-tag-cream.svg" alt="" width={24} height={12} />
      <span className="em-facts">
        <span className="em-brand">jebi.app</span>
        {verified && (
          <>
            <span className="em-dot" aria-hidden="true">·</span>
            <span className="em-status"><Seal size={14} /> Dojang verified</span>
          </>
        )}
      </span>
      <a className="em-icon-link" href={openUrl} target="_blank" rel="noopener" aria-label="Open on jebi.app" title="Open on jebi.app" data-testid="embed-open">
        <Icon name="open" size={16} />
      </a>
    </footer>
  );
}

/** A missing, ineligible or failed card inside the frame: the same surface, one way out. */
export function EmbedUnavailable({ shortId, title }: { shortId: string | null; title: string }) {
  return (
    <section className="em-surface em-unavailable" data-testid="embed-unavailable">
      <div className="em-empty">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo/jebi-tag-cream.svg" alt="" width={40} height={20} />
        <p className="em-empty-title">{title}</p>
      </div>
      <footer className="em-foot">
        <span className="em-facts"><span className="em-brand">jebi.app</span></span>
        <a className="em-open" href={embedOpenUrl(shortId, null)} target="_blank" rel="noopener" data-testid="embed-open">
          Open on jebi.app <Icon name="open" size={14} />
        </a>
      </footer>
    </section>
  );
}

/** EmbedUnavailable for the card in the current URL (the 404 and error states get no params). */
export function EmbedUnavailableHere({ title }: { title: string }) {
  const path = usePathname() ?? "";
  const id = EMBED_PATH_RE.test(path) ? path.slice("/embed/".length) : null;
  return <EmbedUnavailable shortId={id} title={title} />;
}

const FULLY_IN_VIEW = 0.99;

/**
 * Clickjacking defence in depth: the card's run area and the footer must both be entirely in view
 * (IntersectionObserver v1, which accounts for the parent cropping or clipping the frame) and,
 * where the browser supports IntersectionObserver v2, reported as visible (not covered, faded or
 * transformed). Until then the run button reads "Open on jebi.app". The wallet prompt remains the
 * real control.
 */
function useVisibilityGate(cardRef: RefObject<HTMLElement | null>, footRef: RefObject<HTMLElement | null>): { open: boolean; at: number } {
  const [gate, setGate] = useState({ open: false, at: 0 });
  useEffect(() => {
    const card = cardRef.current;
    const foot = footRef.current;
    if (!card || !foot || typeof IntersectionObserver === "undefined") return;
    const v2 = typeof IntersectionObserverEntry !== "undefined" && "isVisible" in IntersectionObserverEntry.prototype;
    const seen = new Map<Element, boolean>();
    let action: Element | null = null;
    const recompute = () => {
      const open = !!action && seen.get(action) === true && seen.get(foot) === true;
      setGate((g) => (g.open === open ? g : { open, at: open ? performance.now() : g.at }));
    };
    const options: IntersectionObserverInit & { trackVisibility?: boolean; delay?: number } = { threshold: [0, 0.5, FULLY_IN_VIEW, 1] };
    if (v2) {
      options.trackVisibility = true;
      options.delay = 100;
    }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const visible = (e as IntersectionObserverEntry & { isVisible?: boolean }).isVisible;
        seen.set(e.target, e.isIntersecting && e.intersectionRatio >= FULLY_IN_VIEW && (!v2 || visible === true));
      }
      recompute();
    }, options);
    // The card re-renders its run area per phase and per step: follow the current one.
    const attach = () => {
      const next = card.querySelector(".jebi-bak__foot");
      if (next === action) return;
      if (action) {
        io.unobserve(action);
        seen.delete(action);
      }
      action = next;
      if (action) io.observe(action);
      recompute();
    };
    io.observe(foot);
    attach();
    const mo = new MutationObserver(attach);
    mo.observe(card, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, [cardRef, footRef]);
  return gate;
}
