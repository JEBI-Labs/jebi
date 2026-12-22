import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { checkDojang } from "@jebi/core";
import { readCardUserCount } from "@/lib/moi-spotlight";
import { cardRunCount } from "@/lib/card-runs";
import { prisma } from "@/lib/db";
import { isPartner } from "@/lib/partners";
import { toGetResponse } from "@/lib/call-logic";
import { baseUrl, demoAttestations, giwaClient, router, routerV2 } from "@/lib/server-config";
import { cardKind } from "@jebi/ui/src/kind";
import { jebiPicture } from "@jebi/ui/src/picture";
import { registryRecords } from "@/lib/onchain-registry";
import { passkeyOffer } from "@/lib/passkey";
import { relayerAddress } from "@/lib/relayer";
import { BakClient } from "./BakClient";
import { CardDeleted } from "./CardDeleted";

// Deduped across generateMetadata + Page for the same request.
const loadMeta = cache(async (shortId: string) => {
  const blink = await prisma.blink.findUnique({ where: { shortId } });
  if (!blink) return null;
  if (blink.deletedAt) return { deleted: true as const };
  // Web audit C-2: only a card its creator signed carries the creator's trust mark.
  const dojang = blink.legacy ? { verified: false, source: null } : await checkDojang(giwaClient, blink.creator as `0x${string}`, demoAttestations);
  const meta = toGetResponse(blink, { baseUrl, dojang, signed: !blink.legacy, partner: isPartner(blink.creator), router, routerV2, onchain: await registryRecords(), sponsor: !!relayerAddress });
  // The card's chosen picture (docs/images.md) is its share image and the page's backdrop: a preset
  // by name, an upload while it is live (a taken-down one falls back to the call type's photograph).
  const chosen = jebiPicture(meta.icon, [baseUrl]);
  const live = chosen?.kind === "upload"
    ? !!(await prisma.uploadedImage.findFirst({ where: { id: chosen.id, removedAt: null }, select: { id: true } }))
    : false;
  const picture = chosen?.kind === "preset" ? `/img/cards/${chosen.name}.jpg` : live ? meta.icon : `/img/cards/${cardKind(meta).picture}.jpg`;
  return { deleted: false as const, meta, picture, passkey: passkeyOffer(blink, meta), createdAt: blink.createdAt.toISOString() };
});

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
