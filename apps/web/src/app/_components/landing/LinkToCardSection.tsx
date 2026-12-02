import { LinkToCard } from "./LinkToCard";
import { LinkToCardA } from "./LinkToCardA";
import { LinkToCardB } from "./LinkToCardB";
import { LinkToCardC } from "./LinkToCardC";
import type { LandingBlock } from "./preview";

/**
 * Design review only: which version of "A link becomes a card" the home page shows. "base" is the
 * production section; a, b and c are variations, picked with `/?ltc=a|b|c`. Once one is chosen, keep
 * its file and delete the others (and this switch, the rewrite in next.config.ts and
 * app/landing-preview).
 */
export type LinkToCardVariant = "base" | "a" | "b" | "c";
export const LTC_VARIANTS = ["a", "b", "c"] as const;

/** The section's subline, per variation (the heading stays "A link becomes a card"). */
export const LTC_LEDE: Record<Exclude<LinkToCardVariant, "base">, string> = {
  a: "What your followers see when you share one: the same post, the same link, now a card they can run.",
  b: "The same link, in two places. Anywhere else it is a preview; on X, with JEBI, it is the card.",
  c: "Paste a card link and see what it carries: a title, the steps of the call, and the pill that runs it.",
};

export function LinkToCardSection({ variant, blocks, host }: { variant: LinkToCardVariant; blocks: LandingBlock[]; host: string }) {
  if (variant === "a") return <LinkToCardA blocks={blocks} host={host} />;
  if (variant === "b") return <LinkToCardB blocks={blocks} host={host} />;
  if (variant === "c") return <LinkToCardC blocks={blocks} host={host} />;
  return <LinkToCard blocks={blocks} host={host} />;
}
