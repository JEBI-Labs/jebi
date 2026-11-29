/** Pure, serialisable facts about registry blocks for the composer and registry pages. */
import type { ArgSpec, BlockDef, BlockInfo, RouterConfig } from "@jebi/core";
import { isRouted, isTokenRouted } from "@jebi/core";

/** Whether any arg (recursively) passes the card creator's address, i.e. a referral / fee recipient. */
export function passesCreatorAddress(args: ArgSpec[]): boolean {
  return args.some((a) =>
    a.source === "creatorAddress" ||
    (a.source === "tuple" && passesCreatorAddress(a.components)) ||
    (a.source === "array" && passesCreatorAddress(a.items)),
  );
}

export function requiresDojang(block: BlockDef): boolean {
  return block.builtin === "name" || /DOJANG[- ]verified (first|wallets only)|must be DOJANG/i.test(block.description);
}

/** A block as the client pages need it: registry info plus derived earning/trust facts. */
export interface ComposerBlock extends BlockInfo {
  routed: boolean;
  referral: boolean;
  gated: boolean;
  needsApproval: boolean;
}

export function toComposerBlock(info: BlockInfo, router: RouterConfig | undefined, routerV2?: RouterConfig): ComposerBlock {
  return {
    ...info,
    // Token routing (JEBI_ROUTER_V2) of a block with a creator-picked target depends on the target,
    // so the composer only marks blocks that are routed whatever the creator picks.
    routed: isRouted(info, router) || isTokenRouted(info, routerV2),
    referral: passesCreatorAddress(info.args) || /creator (is|is set as) the referrer|referrer/i.test(info.description),
    gated: requiresDojang(info),
    needsApproval: (info.approvals?.length ?? 0) > 0,
  };
}
