import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { fetchBeacon, roundAt, roundTime, type ChainInfo, type RandomnessBeacon } from "drand-client";
import { GENESIS_DRAW_LIMIT } from "@/app/points/reward-types";

export const QUICKNET_HASH = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";
const quicknet: ChainInfo = {
  hash: QUICKNET_HASH,
  public_key: "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a",
  period: 3,
  genesis_time: 1692803367,
  groupHash: "f477d5c89f21a17c863a7f937c6a6d15859414d2be09cd448d4279af331c5d3e",
  schemeID: "bls-unchained-g1-rfc9380",
  metadata: { beaconID: "quicknet" },
};
const relays = ["https://api.drand.sh", "https://api2.drand.sh"];

export function scheduledDrawRound(committedAt: Date) {
  // Leave time to commit the roster before the selected round becomes available.
  return roundAt(committedAt.getTime() + 9_000, quicknet) + 1;
}

export function drawRosterHash(wallets: string[]) {
  return createHash("sha256").update(wallets.join("\n")).digest("hex");
}

export function drawWinners(wallets: string[], randomness: string) {
  return wallets.map((account) => ({
    account,
    score: createHash("sha256").update(`${randomness}:${account}`).digest("hex"),
  })).sort((a, b) => a.score.localeCompare(b.score) || a.account.localeCompare(b.account))
    .slice(0, GENESIS_DRAW_LIMIT).map(({ account }) => account);
}

async function verifiedBeacon(host: string, round: number) {
  const baseUrl = `${host}/${QUICKNET_HASH}`;
  const read = async (target: number | "latest") => {
    const response = await fetch(`${baseUrl}/public/${target}`, {
      cache: "no-store", signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) throw new Error(`Quicknet returned ${response.status}`);
    return await response.json() as RandomnessBeacon;
  };
  return fetchBeacon({
    chain: () => ({ baseUrl, info: async () => quicknet }),
    get: read,
    latest: () => read("latest"),
    options: { disableBeaconVerification: false, noCache: true },
  }, round);
}

export async function readDrawBeacon(round: number) {
  await pause(Math.max(0, roundTime(quicknet, round) - Date.now() + 750));
  return Promise.any(relays.map((host) => verifiedBeacon(host, round))).catch(() => null);
}
