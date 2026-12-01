import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { shortAddress } from "@/app/_lib/site";
import { Icon } from "@/app/_components/ui/Icon";
import { readMoiStanding } from "@/lib/moi-ranking";
import { rankPath, RANK_CARD_SIZE } from "../../rank-card";

const loadStanding = cache(readMoiStanding);
type Props = { params: Promise<{ account: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const standing = await loadStanding((await params).account);
  if (!standing) return { title: "Rank not found", robots: { index: false } };

  const url = rankPath(standing.account);
  const title = `#${standing.rank.toLocaleString("en-US")} on the JEBI leaderboard`;
  const description = `${shortAddress(standing.account)} has earned ${standing.points.toLocaleString("en-US")} MOI on GIWA Sepolia.`;
  const picture = { url: `${url}/card.png`, ...RANK_CARD_SIZE, alt: `${title}. ${description}` };
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", siteName: "JEBI", url, title, description, images: [picture] },
    twitter: { card: "summary_large_image", title, description, images: [picture] },
  };
}

export default async function RankPage({ params }: Props) {
  const standing = await loadStanding((await params).account);
  if (!standing) notFound();

  return (
    <section className="container-page page rank-public">
      <p className="live mb-4"><span className="seed-dot" aria-hidden="true" /> GIWA Sepolia</p>
      <h1 className="h-section">JEBI leaderboard rank</h1>
      <Image
        src={`${rankPath(standing.account)}/card.png`}
        {...RANK_CARD_SIZE}
        unoptimized
        preload
        className="rank-card-image mt-6"
        alt={`${shortAddress(standing.account)} is ranked #${standing.rank.toLocaleString("en-US")} with ${standing.points.toLocaleString("en-US")} MOI.`}
      />
      <Link className="btn btn-light mt-6" href="/points#leaderboard">View leaderboard <Icon name="arrow-right" /></Link>
    </section>
  );
}
