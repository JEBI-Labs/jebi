import { cache } from "react";
import { blockRegistry, cardRecipientSafety, checkDojang, type BlockDef, type CallGetResponse, type RecipientVerdict } from "@jebi/core";
import { prisma } from "@/lib/db";
import { toGetResponse } from "@/lib/call-logic";
import { baseUrl, demoAttestations, giwaClient, router, routerV2 } from "@/lib/server-config";
import { cardKind } from "@jebi/ui/src/kind";
import { jebiPicture } from "@jebi/ui/src/picture";
import { registryRecords } from "@/lib/onchain-registry";
import { relayerAddress } from "@/lib/relayer";
import type { EmbedExclude } from "@/lib/embed-partners";

export interface LoadedCard {
  meta: CallGetResponse;
  picture: string;
  createdAt: string;
  /** Published before cards were signed: carries no creator trust mark. */
  legacy: boolean;
}

/** The card exists but its steps no longer resolve. Database and network failures are not this. */
export class CardUnresolvedError extends Error {
  constructor(shortId: string, cause: unknown) {
    super(`card ${shortId} no longer resolves: ${(cause as Error)?.message ?? String(cause)}`, { cause });
    this.name = "CardUnresolvedError";
  }
}

/** One card for its page (/b) or its embed (/embed), deduped across generateMetadata + Page. */
export const loadMeta = cache(async (shortId: string): Promise<LoadedCard | null> => {
  const blink = await prisma.blink.findUnique({ where: { shortId } });
  if (!blink) return null;
  // Web audit C-2: only a card its creator signed carries the creator's trust mark.
  const dojang = blink.legacy ? { verified: false, source: null } : await checkDojang(giwaClient, blink.creator as `0x${string}`, demoAttestations);
  const onchain = await registryRecords();
  let meta: CallGetResponse;
  try {
    meta = toGetResponse(blink, { baseUrl, dojang, signed: !blink.legacy, router, routerV2, onchain, sponsor: !!relayerAddress });
  } catch (e) {
    // The stored card no longer builds (a retired block, a bad definition): not a passing failure.
    throw new CardUnresolvedError(shortId, e);
  }
  // The card's chosen picture (docs/images.md) is its share image and the page's backdrop: a preset
  // by name, an upload while it is live (a taken-down one falls back to the call type's photograph).
  const chosen = jebiPicture(meta.icon, [baseUrl]);
  const live = chosen?.kind === "upload"
    ? !!(await prisma.uploadedImage.findFirst({ where: { id: chosen.id, removedAt: null }, select: { id: true } }))
    : false;
  const picture = chosen?.kind === "preset" ? `/img/cards/${chosen.name}.jpg` : live ? meta.icon : `/img/cards/${cardKind(meta).picture}.jpg`;
  return { meta, picture, createdAt: blink.createdAt.toISOString(), legacy: blink.legacy };
});

export type EmbedRefusal =
  | "unsigned" | "creator-unverified" | "block-unregistered" | "no-steps" | "excluded-card" | "excluded-creator"
  | "recipient-unsafe";

/**
 * Restricted mode (an open embed on a site that is not a partner): every step's block must be
 * recipient-safe (@jebi/core recipientSafety): what the runner sends goes to their own account or
 * to a contract fixed in the seed, never to an address the creator (or anyone) chooses.
 */
export function restrictedSafety(meta: CallGetResponse, registry: { get(id: string): BlockDef | undefined } = blockRegistry): RecipientVerdict {
  const stages = meta.stages ?? [];
  return cardRecipientSafety(stages.map((s) => (s.blockId ? registry.get(s.blockId) : undefined)));
}

/**
 * Whether a card may render inside a partner's frame: signed, by a Dojang-verified creator, every
 * block in the registry, its steps still resolve, and neither it nor its creator excluded by
 * JEBI_EMBED_EXCLUDE. Checked on every frame load.
 */
export function isEmbeddable(
  card: { shortId: string; legacy: boolean; meta: CallGetResponse },
  exclude: EmbedExclude,
  restricted = false,
): { ok: true } | { ok: false; reason: EmbedRefusal } {
  const { meta } = card;
  if (exclude.ids.has(card.shortId.toLowerCase())) return { ok: false, reason: "excluded-card" };
  if (exclude.creators.has(meta.creator.address.toLowerCase())) return { ok: false, reason: "excluded-creator" };
  if (card.legacy || !meta.creator.signed) return { ok: false, reason: "unsigned" };
  if (!meta.creator.dojang.verified) return { ok: false, reason: "creator-unverified" };
  if (!meta.stages?.length || !meta.links.calls.length) return { ok: false, reason: "no-steps" };
  if (!meta.trust?.blocksVerified || !meta.stages.every((s) => s.projectVerified)) return { ok: false, reason: "block-unregistered" };
  if (restricted && !restrictedSafety(meta).safe) return { ok: false, reason: "recipient-unsafe" };
  return { ok: true };
}
