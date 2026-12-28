import { cache } from "react";
import { checkDojang } from "@jebi/core";
import { cardKind } from "@jebi/ui/src/kind";
import { jebiPicture } from "@jebi/ui/src/picture";
import { toGetResponse } from "@/lib/call-logic";
import { prisma } from "@/lib/db";
import { registryRecords } from "@/lib/onchain-registry";
import { isPartner } from "@/lib/partners";
import { passkeyOffer } from "@/lib/passkey";
import { relayerAddress } from "@/lib/relayer";
import { baseUrl, demoAttestations, giwaClient, router, routerV2 } from "@/lib/server-config";

/** A card for its pages, at one of its steps. Deduped across generateMetadata and the page of one request. */
export const loadMeta = cache(async (shortId: string, stage = 0) => {
  const blink = await prisma.blink.findUnique({ where: { shortId } });
  if (!blink) return null;
  if (blink.deletedAt) return { deleted: true as const };
  // Web audit C-2: only a card its creator signed carries the creator's trust mark.
  const dojang = blink.legacy ? { verified: false, source: null } : await checkDojang(giwaClient, blink.creator as `0x${string}`, demoAttestations);
  const meta = toGetResponse(blink, { baseUrl, dojang, signed: !blink.legacy, partner: isPartner(blink.creator), router, routerV2, onchain: await registryRecords(), sponsor: !!relayerAddress, stage });
  // The card's chosen picture (docs/images.md) is its share image and the page's backdrop: a preset
  // by name, an upload while it is live (a taken-down one falls back to the call type's photograph).
  const chosen = jebiPicture(meta.icon, [baseUrl]);
  const live = chosen?.kind === "upload"
    ? !!(await prisma.uploadedImage.findFirst({ where: { id: chosen.id, removedAt: null }, select: { id: true } }))
    : false;
  const picture = chosen?.kind === "preset" ? `/img/cards/${chosen.name}.jpg` : live ? meta.icon : `/img/cards/${cardKind(meta).picture}.jpg`;
  return { deleted: false as const, meta, picture, passkey: stage === 0 ? passkeyOffer(blink, meta) : undefined, createdAt: blink.createdAt.toISOString() };
});
