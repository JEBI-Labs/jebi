import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CardUnresolvedError, isEmbeddable, loadMeta } from "@/lib/card-page";
import { attributedPartner, classifyFrame, EMBED_PATH_RE, embedEnv } from "@/lib/embed-partners";
import { logEvent } from "@/lib/log";
import { EmbedClient } from "./EmbedClient";

type PageParams = {
  params: Promise<{ shortId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// A frame, not a page to index: no canonical, no index.
export const metadata: Metadata = { title: "Card", robots: { index: false, follow: false } };

/**
 * /embed/<shortId>: one card for another site's iframe (docs/operations.md "Card embeds").
 * proxy.ts decides who may frame it; this render classifies the request the same way (partner,
 * restricted or closed) and decides what the frame may do. A card that is missing, no longer
 * resolves or is not embeddable here renders this route's 404, which offers the card on jebi.app.
 *
 * No input comes from the parent page: the only query value read is the `partner` slug (and only
 * when open embeds are off). Amounts, picks and steps are typed by the runner inside the frame.
 */
export default async function EmbedPage({ params, searchParams }: PageParams) {
  const { shortId } = await params;
  const query = await searchParams;
  const h = await headers();
  const env = embedEnv();
  const frame = classifyFrame(h.get("referer"), env);
  const restricted = frame.mode === "restricted";
  // Open embeds: the partner is whoever the browser's Referer names (a spoofed ?partner is ignored).
  // Allowlist only: the ?partner slug, checked against the Referer and Sec-Fetch-Dest.
  const partner = frame.mode === "partner"
    ? frame.slug
    : frame.mode === "closed"
      ? attributedPartner({ partner: typeof query.partner === "string" ? query.partner : null, fetchDest: h.get("sec-fetch-dest"), referer: h.get("referer") }, env.partners)
      : null;
  const site = frame.mode === "restricted" ? frame.site : null;
  // The proxy allows framing for exactly this shape; anything else is not an embed.
  if (!EMBED_PATH_RE.test(`/embed/${shortId}`)) {
    logEvent("embed_view", { shortId: null, partner, mode: frame.mode, embeddable: false, reason: "bad-id" });
    notFound();
  }
  let loaded: Awaited<ReturnType<typeof loadMeta>> = null;
  let reason: string | null = null;
  try {
    loaded = await loadMeta(shortId);
    if (!loaded) reason = "not-found";
  } catch (e) {
    // Only a card whose steps no longer resolve is "can't be embedded"; a database or network
    // failure goes to error.tsx ("This card did not load.").
    if (!(e instanceof CardUnresolvedError)) throw e;
    reason = "unresolved";
  }
  if (loaded) {
    const check = isEmbeddable({ shortId, legacy: loaded.legacy, meta: loaded.meta }, env.exclude, restricted);
    if (!check.ok) reason = check.reason;
  }
  logEvent("embed_view", { shortId, partner, mode: frame.mode, site, embeddable: reason === null, reason });
  if (!loaded || reason !== null) notFound();
  // Sponsored gas in a frame is a per-partner switch, decided here and never by the client; a
  // restricted frame never offers it.
  const sponsor = !restricted && partner !== null && env.sponsor.includes(partner);
  return <EmbedClient meta={loaded.meta} shortId={shortId} partner={partner} sponsor={sponsor} restricted={restricted} site={site} />;
}
