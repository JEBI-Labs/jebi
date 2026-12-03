import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CardUnresolvedError, isEmbeddable, loadMeta } from "@/lib/card-page";
import { attributedPartner, EMBED_PATH_RE, embedEnv } from "@/lib/embed-partners";
import { logEvent } from "@/lib/log";
import { EmbedClient } from "./EmbedClient";

type PageParams = {
  params: Promise<{ shortId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// A frame, not a page to index: no canonical, no index.
export const metadata: Metadata = { title: "Card", robots: { index: false, follow: false } };

/**
 * /embed/<shortId>: one card for a partner's iframe (docs/operations.md "Card embeds"). Framing is
 * allowed by proxy.ts for the JEBI_EMBED_PARTNERS origins only. A card that is missing, no longer
 * resolves or is not embeddable renders this route's 404, which offers the card on jebi.app.
 */
export default async function EmbedPage({ params, searchParams }: PageParams) {
  const { shortId } = await params;
  const query = await searchParams;
  const h = await headers();
  const env = embedEnv();
  const partner = attributedPartner(
    { partner: typeof query.partner === "string" ? query.partner : null, fetchDest: h.get("sec-fetch-dest"), referer: h.get("referer") },
    env.partners,
  );
  // The proxy allows framing for exactly this shape; anything else is not an embed.
  if (!EMBED_PATH_RE.test(`/embed/${shortId}`)) {
    logEvent("embed_view", { shortId: null, partner, embeddable: false, reason: "bad-id" });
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
    const check = isEmbeddable({ shortId, legacy: loaded.legacy, meta: loaded.meta }, env.exclude);
    if (!check.ok) reason = check.reason;
  }
  logEvent("embed_view", { shortId, partner, embeddable: reason === null, reason });
  if (!loaded || reason !== null) notFound();
  // Sponsored gas in a frame is a per-partner switch, decided here and never by the client.
  const sponsor = partner !== null && env.sponsor.includes(partner);
  return <EmbedClient meta={loaded.meta} shortId={shortId} partner={partner} sponsor={sponsor} />;
}
