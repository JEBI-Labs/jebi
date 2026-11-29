import type { Metadata } from "next";
import { connection } from "next/server";
import { blockRegistry, toBlockInfo, MOI_POINTS, CHAIN_MAX_STAGES } from "@jebi/core";
import { router, routerV2 } from "@/lib/server-config";
import { toComposerBlock } from "../_lib/blocks";
import { commissionInfo } from "../_lib/commission";
import { ComposeClient } from "./ComposeClient";

export const metadata: Metadata = {
  title: "Compose a card",
  description: "Pick verified blocks, chain them into one card, share the link and earn when people run it.",
};

export default async function ComposePage() {
  // Router config and the creator share are read per request, not frozen at build time.
  await connection();
  const blocks = blockRegistry.blocks.map((b) => toComposerBlock(toBlockInfo(b), router, routerV2));
  const commission = await commissionInfo();
  return (
    <ComposeClient
      blocks={blocks}
      commission={commission}
      maxStages={CHAIN_MAX_STAGES}
      points={{ create: MOI_POINTS.cardCreate, executed: MOI_POINTS.creatorExecute }}
    />
  );
}
