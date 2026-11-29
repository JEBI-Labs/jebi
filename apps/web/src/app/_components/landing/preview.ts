import type { CallGetResponse, StageSummary } from "@jebi/core";

/** What the landing needs to know about a registry block (serialised from the seed on the server). */
export interface LandingBlock {
  id: string;
  name: string;
  /** The block's action label, e.g. "Mint NFT". */
  label: string;
  description: string;
  category: string;
  chainId: number;
  /** Goes through JebiRouter (carries the commission) on this server. */
  routed: boolean;
  project: { id: string; name: string; verified: boolean };
}

const NOBODY = "0x0000000000000000000000000000000000000000" as const;

/** "Mint GOURD NFT", "Mint NFT, then wrap ETH", "Mint NFT, wrap ETH and send". */
export function suggestTitle(blocks: LandingBlock[]): string {
  const labels = blocks.map((b) => b.label);
  if (labels.length === 0) return "Your card";
  if (labels.length === 1) return blocks[0].name;
  // Later labels start lower case; acronyms inside them (ETH, NFT) stay as they are.
  const rest = labels.slice(1).map((l) => (/^[A-Z][a-z]/.test(l) ? l[0].toLowerCase() + l.slice(1) : l));
  if (labels.length === 2) return `${labels[0]}, then ${rest[0]}`;
  return `${[labels[0], ...rest.slice(0, -1)].join(", ")} and ${rest[rest.length - 1]}`;
}

/**
 * Card metadata for a non-executing preview of `blocks`, in the same shape GET /api/calls returns,
 * the way Compose builds its preview. Nothing in it is signed or sent.
 */
export function previewMeta(blocks: LandingBlock[], opts: { stage?: number; title?: string; description?: string } = {}): CallGetResponse {
  const total = blocks.length;
  const stage = Math.min(Math.max(opts.stage ?? 0, 0), Math.max(total - 1, 0));
  const stages: StageSummary[] = blocks.map((b, i) => ({
    index: i, total, blockId: b.id, blockName: b.name, projectName: b.project.name,
    projectVerified: b.project.verified, chainId: b.chainId, label: b.label, routed: b.routed,
  }));
  const current = blocks[stage];
  const label = total > 1 ? `Stage ${stage + 1}/${total} — ${current.label}` : current.label;
  const dojang = { verified: false, source: null } as const;
  return {
    icon: "/card-icon.png",
    title: opts.title ?? suggestTitle(blocks),
    description: opts.description ?? blocks.map((b) => b.name).join(" → "),
    label,
    links: { calls: [{ href: "#", label, parameters: [] }] },
    creator: { address: NOBODY, dojang },
    stages,
    stage,
    chainId: current.chainId,
    trust: { dojang, blocksVerified: blocks.every((b) => b.project.verified) },
  };
}
