import type { AwardKind } from "./reward-types";

export const GENESIS_ART_SIZE = { width: 1120, height: 628 };
export const GENESIS_ART_TEXT: Record<AwardKind, string> = { ranked: "Ranked edition", draw: "Community edition" };

export function genesisArtPath(kind: AwardKind) {
  return `/points/genesis/${kind}/card.png`;
}
