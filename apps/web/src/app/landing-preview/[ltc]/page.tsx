import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HomeContent } from "../../_components/landing/HomeContent";
import { LTC_VARIANTS } from "../../_components/landing/LinkToCardSection";

/**
 * Design review only: the home page with a variation of "A link becomes a card". Reached as
 * `/?ltc=a|b|c` (a rewrite in next.config.ts); delete this route once a variation is chosen.
 */
export const revalidate = 600;
export const dynamicParams = false;

export function generateStaticParams() {
  return LTC_VARIANTS.map((ltc) => ({ ltc }));
}

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function LandingPreview({ params }: { params: Promise<{ ltc: string }> }) {
  const { ltc } = await params;
  const v = LTC_VARIANTS.find((x) => x === ltc);
  if (!v) notFound();
  return <HomeContent ltc={v} />;
}
