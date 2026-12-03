import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { POINT_REASONS } from "@jebi/core";
import { readCardUserCount } from "@/lib/moi-spotlight";
import { prisma } from "@/lib/db";
import { isEmbeddable, loadMeta } from "@/lib/card-page";
import { embedEnv } from "@/lib/embed-partners";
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
  // "Copy embed code": with open embeds, only for a card any site may show (restricted rules);
  // otherwise only while partners are configured and the card passes the partner rules.
  const env = embedEnv();
  const embeddable = env.open
    ? isEmbeddable({ shortId, legacy: loaded.legacy, meta: loaded.meta }, env.exclude, true).ok
    : env.partners.size > 0 && isEmbeddable({ shortId, legacy: loaded.legacy, meta: loaded.meta }, env.exclude).ok;
  return <BakClient meta={loaded.meta} shortId={shortId} executions={executions} createdAt={loaded.createdAt} picture={loaded.picture} cardUsers={cardUsers} embeddable={embeddable} />;
}
