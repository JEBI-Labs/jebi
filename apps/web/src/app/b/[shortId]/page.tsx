import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { readCardUserCount } from "@/lib/moi-spotlight";
import { cardRunCount } from "@/lib/card-runs";
import { BakClient } from "./BakClient";
import { CardDeleted } from "./CardDeleted";
import { loadMeta } from "./load";

type PageParams = { params: Promise<{ shortId: string }> };

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const { shortId } = await params;
  const loaded = await loadMeta(shortId);
  if (!loaded) return { title: "Card not found", robots: { index: false } };
  if (loaded.deleted) return { title: "Card deleted", robots: { index: false } };
  const { meta, picture } = loaded;
  const url = `/b/${shortId}`;
  return {
    title: meta.title,
    description: meta.description,
    alternates: { canonical: url },
    openGraph: { type: "website", siteName: "JEBI", url, title: meta.title, description: meta.description, images: [picture] },
    twitter: { card: "summary_large_image", title: meta.title, description: meta.description, images: [picture] },
  };
}

export default async function Page({ params }: PageParams) {
  const { shortId } = await params;
  const loaded = await loadMeta(shortId);
  if (!loaded) notFound();
  if (loaded.deleted) return <CardDeleted />;
  const [executions, cardUsers] = await Promise.all([
    cardRunCount(shortId),
    readCardUserCount(shortId),
  ]);
  return <BakClient meta={loaded.meta} shortId={shortId} executions={executions} createdAt={loaded.createdAt} picture={loaded.picture} cardUsers={cardUsers} {...(loaded.passkey && { passkey: loaded.passkey })} />;
}
