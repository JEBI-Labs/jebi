import type { Metadata } from "next";
import { Suspense } from "react";
import { blockRegistry } from "@jebi/core";
import { CardSkeleton } from "../_components/ui/bits";
import { ExploreClient, type BlockLite } from "./ExploreClient";

export const metadata: Metadata = {
  title: "Cards",
  description: "Browse cards composed from verified GIWA blocks and run them with your wallet.",
};

export default function ExplorePage() {
  const blocks: BlockLite[] = blockRegistry.blocks.map((b) => ({
    id: b.id, category: b.category, projectId: b.project.id, projectName: b.project.name,
  }));
  return (
    <Suspense fallback={<div className="container-page page"><div className="mx-auto" style={{ maxWidth: 320 }}><CardSkeleton /></div></div>}>
      <ExploreClient blocks={blocks} />
    </Suspense>
  );
}
