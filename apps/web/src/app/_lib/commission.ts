import { parseAbi } from "viem";
import { giwaClient, router as routerV1, routerV2 } from "@/lib/server-config";

export interface CommissionInfo {
  router: `0x${string}`;
  feeBps: number;
  /** Creator's share of the fee, in bps of the fee (7000 = 70%). */
  creatorShareBps: number;
}

/** Deployed JebiRouter value (contracts/scripts/deploy-router.ts), used if the chain read fails. */
const FALLBACK_CREATOR_SHARE_BPS = 7000;
const ABI = parseAbi(["function creatorShareBps() view returns (uint16)"]);

let cached: { at: number; value: number } | null = null;

/**
 * Commission terms when JEBI_ROUTER (or, failing that, JEBI_ROUTER_V2) is configured; null when
 * every call is built directly. Both routers share JEBI_FEE_BPS and the 70% creator share.
 */
export async function commissionInfo(): Promise<CommissionInfo | null> {
  const router = routerV1 ?? routerV2;
  if (!router) return null;
  if (!cached || Date.now() - cached.at > 10 * 60_000) {
    let value = FALLBACK_CREATOR_SHARE_BPS;
    try {
      value = Number(await giwaClient.readContract({ address: router.address, abi: ABI, functionName: "creatorShareBps" }));
    } catch {
      /* keep the fallback */
    }
    cached = { at: Date.now(), value };
  }
  return { router: router.address, feeBps: router.feeBps, creatorShareBps: cached.value };
}
