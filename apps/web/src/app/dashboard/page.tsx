import type { Metadata } from "next";
import { getAddress, isAddress } from "viem";
import { DashboardClient } from "./DashboardClient";

export const metadata: Metadata = {
  title: "Dashboard",
  description: "How your cards are doing: runs, runners, creator MOI and the commission your cards earned on GIWA Sepolia.",
};

/** /dashboard?account=0x… shows another creator's cards, read only (all of it is public through the stats API). */
export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { account: raw } = await searchParams;
  const account = typeof raw === "string" && isAddress(raw.trim(), { strict: false }) ? getAddress(raw.trim()) : undefined;
  return <DashboardClient viewAccount={account} invalidAccount={typeof raw === "string" && raw.trim() !== "" && !account} />;
}
