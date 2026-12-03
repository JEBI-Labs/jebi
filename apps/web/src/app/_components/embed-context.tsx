"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { EMBED_PATH_RE } from "@/lib/embed-partners";

/**
 * Card embeds (/embed/<shortId>): the card runs inside a partner's iframe. Inside a frame nothing
 * may navigate the frame itself (a client-side route change would show a page whose headers forbid
 * framing without the browser ever checking them), so every site link opens a new tab instead.
 */
export interface Embed {
  embedded: boolean;
  /** The partner the server attributed this frame load to (validated slug), or null. */
  partner: string | null;
  /** Sponsored gas allowed in this frame (JEBI_EMBED_SPONSOR, decided on the server). */
  sponsor: boolean;
  /** The visibility gate: the run button and the footer are fully in view. */
  gateOpen: boolean;
  /** When the gate last opened (performance.now()), so a press right after it is ignored. */
  gateOpenedAt: number;
  /** "Open on jebi.app": the card's own page, in a new tab. */
  openUrl: string | null;
}

const NOT_EMBEDDED: Embed = { embedded: false, partner: null, sponsor: false, gateOpen: true, gateOpenedAt: 0, openUrl: null };
/** On /embed/* but outside the provider (a toast, a dialog): embedded, nothing allowed. */
const EMBED_FALLBACK: Embed = { embedded: true, partner: null, sponsor: false, gateOpen: false, gateOpenedAt: 0, openUrl: null };

/** Presses this soon after the gate opens are ignored, so a label switch cannot be timed under the cursor. */
export const GATE_SETTLE_MS = 600;
/** How long connecting may hang inside a frame before the card offers jebi.app instead. */
export const EMBED_CONNECT_TIMEOUT_MS = 45_000;

export const EmbedContext = createContext<Embed | null>(null);

export function isEmbedPath(pathname: string | null | undefined): boolean {
  return !!pathname && EMBED_PATH_RE.test(pathname);
}

export function useEmbed(): Embed {
  const ctx = useContext(EmbedContext);
  const pathname = usePathname();
  if (ctx) return ctx;
  return isEmbedPath(pathname) ? EMBED_FALLBACK : NOT_EMBEDDED;
}

/**
 * The site's public origin for links out of a frame: NEXT_PUBLIC_BASE_URL when it is https
 * (production, staging), else jebi.app.
 */
export const SITE_ORIGIN: string = (() => {
  const raw = process.env.NEXT_PUBLIC_BASE_URL;
  try {
    if (raw && new URL(raw).protocol === "https:") return new URL(raw).origin;
  } catch { /* fall through */ }
  return "https://jebi.app";
})();

export function siteUrl(path: string): string {
  return new URL(path, SITE_ORIGIN).toString();
}

/** A site link: next/link normally, a plain new-tab link to the absolute URL inside an embed. */
export function SiteLink({ embedded, href, className, children, onClick }: {
  embedded: boolean;
  href: string;
  className?: string;
  children: React.ReactNode;
  onClick?: () => void;
}) {
  if (embedded) {
    return <a className={className} href={siteUrl(href)} target="_blank" rel="noopener" onClick={onClick}>{children}</a>;
  }
  return <Link className={className} href={href} onClick={onClick}>{children}</Link>;
}

/**
 * Backstop for the links above: a document that loaded on /embed/* never changes route on the
 * client. If it does, the current URL is loaded as a document, whose own headers then refuse the
 * frame. Mounted at the root (Providers), so it outlives the embed's own layout.
 */
export function EmbedNavGuard() {
  const pathname = usePathname();
  const startedEmbedded = useRef<boolean | null>(null);
  useEffect(() => {
    if (startedEmbedded.current === null) startedEmbedded.current = isEmbedPath(window.location.pathname);
    if (startedEmbedded.current && !isEmbedPath(pathname)) window.location.replace(window.location.href);
  }, [pathname]);
  return null;
}
