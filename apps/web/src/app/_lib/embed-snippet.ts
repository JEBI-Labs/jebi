import { EMBED_PATH_RE, EMBED_SLUG_RE } from "@/lib/embed-partners";

/**
 * The iframe height to recommend: the tallest content measured (Playwright, local build) at 320 and
 * 360 px wide, 464 px for a two-step card with an amount field in partner mode (restricted mode,
 * risk line included: 458 px), rounded up. Notes that appear while a card runs in a partner frame
 * may scroll inside it. See docs/operations.md "Card embeds".
 */
export const EMBED_HEIGHT = 472;

/** The run button's label when a card in a frame hands over to its own page on jebi.app. */
export const RUN_ON_SITE = "Run on jebi.app";

/** The restricted-mode risk line, word for word (the embed and the guide show it). */
export const RISK_LINE = "Shown on another site. Check the amount and the wallet prompt.";

/** `& " ' < >` escaped for an HTML attribute value. Card titles are user-controlled. */
export function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * The one-line iframe for a card, or null for an id that is not a card short id. `color-scheme:light`
 * keeps the frame's canvas transparent on dark pages too; the corners follow the card.
 */
export function embedSnippet({ origin, shortId, title, partner }: { origin: string; shortId: string; title: string; partner?: string | null }): string | null {
  if (!EMBED_PATH_RE.test(`/embed/${shortId}`)) return null;
  let base: string;
  try {
    base = new URL(origin).origin;
  } catch {
    return null;
  }
  const slug = partner && EMBED_SLUG_RE.test(partner) ? `?partner=${partner}` : "";
  return `<iframe src="${escapeAttr(`${base}/embed/${shortId}${slug}`)}" title="${escapeAttr(`JEBI card: ${title}`)}" width="100%" height="${EMBED_HEIGHT}" style="max-width:500px;border:0;border-radius:24px;color-scheme:light" loading="lazy"></iframe>`;
}
