import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { POINT_REASONS } from "@jebi/core";
import { readCardUserCount } from "@/lib/moi-spotlight";
import { prisma } from "@/lib/db";
import { loadMeta } from "@/lib/card-page";
import { BakClient } from "./BakClient";

type PageParams = { params: Promise<{ shortId: string }> };

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const { shortId } = await params;
  const loaded = await loadMeta(shortId);
  if (!loaded) return { title: "Card not found", robots: { index: false } };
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
  const [executions, cardUsers] = await Promise.all([
    prisma.pointEvent.count({ where: { shortId, reason: POINT_REASONS.execute } }),
    readCardUserCount(shortId),
  ]);
  return <BakClient meta={loaded.meta} shortId={shortId} executions={executions} createdAt={loaded.createdAt} picture={loaded.picture} cardUsers={cardUsers} />;
}
