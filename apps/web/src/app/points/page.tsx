import type { Metadata } from "next";
import { MOI_POINTS } from "@jebi/core";
import { PointsClient } from "./PointsClient";

export const metadata: Metadata = {
  title: "Points",
  description: "MOI points for running cards, for publishing cards and for having your cards run on GIWA.",
};

export default function PointsPage() {
  return <PointsClient rules={{ execute: MOI_POINTS.execute, creatorExecute: MOI_POINTS.creatorExecute, cardCreate: MOI_POINTS.cardCreate }} />;
}
