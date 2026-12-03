"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { usePathname } from "next/navigation";
import { BakCard } from "@jebi/ui";
import type { CallGetResponse } from "@jebi/core";
import { CARD_PICTURES, IMAGE_ORIGINS, RunnableCard } from "../../_components/RunnableCard";
import { EmbedContext, siteUrl, type Embed } from "../../_components/embed-context";
import { RISK_LINE, RUN_ON_SITE } from "../../_lib/embed-snippet";
import { EMBED_PATH_RE } from "@/lib/embed-partners";
import { Icon, Seal } from "../../_components/ui/Icon";
import { WalletProviders } from "../../providers";

export function embedOpenUrl(shortId: string | null, partner: string | null): string {
  if (!shortId) return siteUrl("/");
  return siteUrl(`/b/${shortId}${partner ? `?partner=${partner}` : ""}`);
}

/**
 * The card inside another site's iframe: the compact card with its block trust and fee, and a
 * footer that always names jebi.app, the creator's Dojang status and a link to the card's page.
 *
 * Partner mode (a partner origin, or the allowlist with open embeds off) runs the card in the
 * frame with the visitor's wallet, behind the visibility gate. Restricted mode (an open embed on
 * any other site) has no wallet path at all: the run button opens the card on jebi.app in a new
 * tab, and a risk line names the site.
 */
export function EmbedClient(props: {
  meta: CallGetResponse;
  shortId: string;
  partner: string | null;
  sponsor: boolean;
  restricted?: boolean;
  /** The embedding site's origin from the Referer (restricted mode), or null when unknown. */
  site?: string | null;
}) {
  return props.restricted
    ? <RestrictedEmbed meta={props.meta} shortId={props.shortId} site={props.site ?? null} />
    : <PartnerEmbed meta={props.meta} shortId={props.shortId} partner={props.partner} sponsor={props.sponsor} />;
}

/** Text and files dragged in from the page around the frame never land in the card's inputs. */
const blockDrop = (e: React.DragEvent) => e.preventDefault();

function PartnerEmbed({ meta, shortId, partner, sponsor }: { meta: CallGetResponse; shortId: string; partner: string | null; sponsor: boolean }) {
  const surfaceRef = useRef<HTMLElement>(null);
  const gate = useVisibilityGate(surfaceRef);
  const openUrl = embedOpenUrl(shortId, partner);
  const value = useMemo<Embed>(
    () => ({ embedded: true, partner, sponsor, gateOpen: gate.open, gateOpenedAt: gate.at, openUrl }),
    [gate.at, gate.open, openUrl, partner, sponsor],
  );
  return (
    <WalletProviders>
      <EmbedContext.Provider value={value}>
        <section
          ref={surfaceRef}
          className="em-surface"
          aria-label={`JEBI card: ${meta.title}`}
          data-gate={gate.open ? "open" : "closed"}
          data-mode="full"
          onDragOverCapture={blockDrop}
          onDropCapture={blockDrop}
        >
          <h1 className="sr-only">{meta.title}</h1>
          <div className="em-card">
            <RunnableCard meta={meta} variant="compact" trust openLink={false} />
          </div>
          <EmbedFooter openUrl={openUrl} verified={meta.creator.dojang.verified} />
        </section>
      </EmbedContext.Provider>
    </WalletProviders>
  );
}

/**
 * Restricted mode: the card as a picture of itself. No wagmi, no provider, no inputs: nothing in
 * this tree can reach a wallet. Its one button opens the card on jebi.app in a new tab, where the
 * runner sees the real address bar.
 */
function RestrictedEmbed({ meta, shortId, site }: { meta: CallGetResponse; shortId: string; site: string | null }) {
  const openUrl = embedOpenUrl(shortId, null);
  const open = () => {
    window.open(openUrl, "_blank", "noopener");
  };
  const domain = site ? registrableDomain(site) : null;
  return (
    <section className="em-surface" aria-label={`JEBI card: ${meta.title}`} data-gate="none" data-mode="restricted" onDragOverCapture={blockDrop} onDropCapture={blockDrop}>
      <h1 className="sr-only">{meta.title}</h1>
      <div className="em-card">
        <div className="card-slot flex flex-col gap-3">
          <BakCard
            variant="compact"
            pictureBase={CARD_PICTURES}
            imageOrigins={IMAGE_ORIGINS}
            meta={meta}
            state={{ phase: "idle" }}
            inert
            showTrust
            showCommission
            buttonLabel={RUN_ON_SITE}
            onExecute={open}
            onExecuteBatch={open}
            onRetry={() => {}}
          />
        </div>
      </div>
      <div className="em-risk" role="note" data-testid="embed-risk">
        <Icon name="warn" size={16} />
        <p>
          <span className="em-risk-line">{RISK_LINE}</span>
          <span className="em-risk-site" data-testid="embed-site">
            Site: <strong className="em-risk-domain">{domain ?? "unknown site"}</strong>
            {site && <span className="num"> {site}</span>}
          </span>
        </p>
      </div>
      <EmbedFooter openUrl={openUrl} verified={meta.creator.dojang.verified} />
    </section>
  );
}

/**
 * The part of a host people recognise ("verify-x.com" for "https://login.verify-x.com"): the last
 * two labels, or three under a common second-level suffix (co.uk, com.au, …). An approximation
 * without the public suffix list; IP addresses and single labels are shown as they are.
 */
export function registrableDomain(origin: string): string {
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    return origin;
  }
  if (/^[\d.]+$/.test(host) || host.includes(":") || !host.includes(".")) return host;
  const labels = host.split(".");
  const second = labels[labels.length - 2];
  const take = labels.length >= 3 && labels[labels.length - 1].length === 2 && /^(co|com|net|org|gov|ac|edu|ne|or|go)$/.test(second) ? 3 : 2;
  return labels.slice(-take).join(".");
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
 * Below this devicePixelRatio the card is drawn smaller than three quarters of its size (the page
 * zoomed the iframe down, or the browser is zoomed far out on a low-density screen): the run
 * button hands over to jebi.app instead.
 */
const MIN_PIXEL_RATIO = 0.75;

/**
 * Clickjacking defence in depth for partner mode. The gate opens only when the whole card surface
 * (title, description, inputs, button, footer) is entirely in view (IntersectionObserver v1, which
 * accounts for the parent cropping the frame), IntersectionObserver v2 reports it visible (not
 * covered, faded, filtered, scaled down or rotated), and the frame is not zoomed down
 * (MIN_PIXEL_RATIO). Without v2 (Firefox, Safari) it never opens: the run button reads "Run on
 * jebi.app". Known gap: v2 does not see a CSS mask on the iframe; partner origins are trusted not
 * to do that. The wallet prompt remains the real control.
 */
function useVisibilityGate(surfaceRef: RefObject<HTMLElement | null>): { open: boolean; at: number } {
  const [gate, setGate] = useState({ open: false, at: 0 });
  useEffect(() => {
    const surface = surfaceRef.current;
    const v2 = typeof IntersectionObserverEntry !== "undefined" && "isVisible" in IntersectionObserverEntry.prototype;
    // Fail closed: no observer, or no visibility tracking, and the gate stays shut.
    if (!surface || typeof IntersectionObserver === "undefined" || !v2) return;
    let visible = false;
    const recompute = () => {
      const open = visible && window.devicePixelRatio >= MIN_PIXEL_RATIO;
      setGate((g) => (g.open === open ? g : { open, at: open ? performance.now() : g.at }));
    };
    // CSS zoom on the iframe shrinks the card without any transform IntersectionObserver v2 sees;
    // it shows as a lower devicePixelRatio inside the frame. Re-check it, since it can change any time.
    const zoomCheck = window.setInterval(recompute, 500);
    const options: IntersectionObserverInit & { trackVisibility?: boolean; delay?: number } = {
      threshold: [0, 0.5, FULLY_IN_VIEW, 1],
      trackVisibility: true,
      delay: 100,
    };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const seen = (e as IntersectionObserverEntry & { isVisible?: boolean }).isVisible === true;
        visible = e.isIntersecting && e.intersectionRatio >= FULLY_IN_VIEW && seen;
      }
      recompute();
    }, options);
    io.observe(surface);
    return () => {
      io.disconnect();
      window.clearInterval(zoomCheck);
    };
  }, [surfaceRef]);
  return gate;
}
