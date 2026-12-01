import type { Metadata } from "next";
import { getAddress, isAddress } from "viem";
import { MOI_POINTS } from "@jebi/core";
import { PointsClient } from "./PointsClient";
import { INVITE_CODE_RE } from "@/lib/moi-program";
import { CONFIG } from "@/lib/server-config";
import { pointsRequireX, xOAuthConfig } from "@/lib/x-identity";

export const metadata: Metadata = {
  title: "Points",
  description: "MOI points for running cards, for publishing cards and for having your cards run on GIWA, and the commission your cards earned.",
};

/** /points?account=0x… shows another wallet's points and earnings, read only (the extension links here). */
export default async function PointsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { account: raw, ref, x } = await searchParams;
  const account = typeof raw === "string" && isAddress(raw.trim(), { strict: false }) ? getAddress(raw.trim()) : undefined;
  const code = typeof ref === "string" ? ref.trim().toLowerCase() : "";
  return (
    <PointsClient
      rules={{ execute: MOI_POINTS.execute, creatorExecute: MOI_POINTS.creatorExecute, cardCreate: MOI_POINTS.cardCreate }}
      viewAccount={account}
      invalidAccount={typeof raw === "string" && raw.trim() !== "" && !account}
      origin={CONFIG.baseUrl}
      invite={INVITE_CODE_RE.test(code) ? code : undefined}
      requiresX={pointsRequireX()}
      xAvailable={!!xOAuthConfig()}
      xOutcome={typeof x === "string" ? x : undefined}
    />
  );
}
