import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { checkDojang, POINT_REASONS } from "@jebi/core";
import { prisma } from "@/lib/db";
import { toGetResponse } from "@/lib/call-logic";
import { baseUrl, demoAttestations, giwaClient, router, routerV2 } from "@/lib/server-config";
import { cardKind } from "@jebi/ui/src/kind";
import { jebiPicture } from "@jebi/ui/src/picture";
import { registryRecords } from "@/lib/onchain-registry";
import { relayerAddress } from "@/lib/relayer";
import { BakClient } from "./BakClient";

// Deduped across generateMetadata + Page for the same request.
const loadMeta = cache(async (shortId: string) => {
  const blink = await prisma.blink.findUnique({ where: { shortId } });
  if (!blink) return null;
  // Web audit C-2: only a card its creator signed carries the creator's trust mark.
  const dojang = blink.legacy ? { verified: false, source: null } : await checkDojang(giwaClient, blink.creator as `0x${string}`, demoAttestations);
  return { meta: toGetResponse(blink, { baseUrl, dojang, signed: !blink.legacy, router, routerV2, onchain: await registryRecords(), sponsor: !!relayerAddress }), createdAt: blink.createdAt.toISOString() };
});

type PageParams = { params: Promise<{ shortId: string }> };

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const { shortId } = await params;
  const loaded = await loadMeta(shortId);
  if (!loaded) return { title: "Card not found" };
  const { meta } = loaded;
  // The card's chosen picture (docs/images.md) is its share image too: a preset by name, an upload
  // while it is live (a taken-down one falls back to the call type's photograph).
  const chosen = jebiPicture(meta.icon, [baseUrl]);
  const live = chosen?.kind === "upload"
    ? !!(await prisma.uploadedImage.findFirst({ where: { id: chosen.id, removedAt: null }, select: { id: true } }))
    : false;
  const picture = chosen?.kind === "preset" ? `/img/cards/${chosen.name}.jpg` : live ? meta.icon : `/img/cards/${cardKind(meta).picture}.jpg`;
  return {
    title: meta.title,
    description: meta.description,
    openGraph: { title: meta.title, description: meta.description, images: [picture] },
    twitter: { card: "summary_large_image", title: meta.title, description: meta.description, images: [picture] },
  };
}

export default async function Page({ params }: PageParams) {
  const { shortId } = await params;
  const loaded = await loadMeta(shortId);
  if (!loaded) notFound();
  const executions = await prisma.pointEvent.count({ where: { shortId, reason: POINT_REASONS.execute } });
  return (
    <div className="container-page page">
      <nav aria-label="Breadcrumb" className="meta mb-8">
        <span><Link href="/explore" className="hover:text-text">Cards</Link></span>
        <span aria-current="page" className="text-text-muted">{loaded.meta.title}</span>
      </nav>
      <BakClient meta={loaded.meta} shortId={shortId} executions={executions} createdAt={loaded.createdAt} />
    </div>
  );
}
