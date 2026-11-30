/** Client-side helpers for the block performance dashboard and creator earnings. */
import { formatUnits } from "viem";
import type { AssetAmount, Totals, Trend } from "@/lib/stats";
import type { BlockRow } from "@/lib/stats-api";
import type { BlockDetail } from "@/lib/stats";
import type { BlockFacts } from "@/lib/stats-api";

export type { AssetAmount, BlockRow, Totals, Trend };
export type BlockDetailRow = BlockFacts & BlockDetail;

export interface StatsSource {
  asOf: string;
  builtAt: string;
  chainId: number;
  router: string | null;
  fromBlock: number | null;
  scannedTo: number | null;
  stale: boolean;
  problem: "off" | "unscannable" | "rpc" | null;
}

export interface OverallStats { source: StatsSource; totals: Totals; amounts: AssetAmount[]; trend: Trend; unmappedRouterRuns: number }
export interface BlocksStats { source: StatsSource; totals: Totals; amounts: AssetAmount[]; blocks: BlockRow[] }
export interface BlockStatsAnswer { source: StatsSource; block: BlockDetailRow }
export interface EarnedAmount { asset: string; symbol: string; decimals: number; amount: string }
export interface CreatorStats {
  source: StatsSource;
  account: string;
  runs: number;
  earned: EarnedAmount[];
  cards: { shortId: string | null; title: string | null; runs: number; earned: EarnedAmount[] }[];
  tokens: { address: string; symbol: string; decimals: number }[];
}

/** How often a visible dashboard asks again (the server's snapshot lives 30 s). */
export const POLL_MS = 25_000;

export async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try { msg = ((await res.json()) as { error?: string }).error ?? msg; } catch { /* not JSON */ }
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return (await res.json()) as T;
}

/**
 * A raw token amount for people: whole part with separators, then up to four significant
 * digits of the fraction (truncated, never rounded up). Tiny testnet amounts stay visible:
 * 70000000000 wei → "0.00000007".
 */
export function formatAmount(raw: string | bigint, decimals: number): string {
  const s = formatUnits(BigInt(raw), decimals);
  const [int, frac = ""] = s.split(".");
  const whole = BigInt(int).toLocaleString("en-US");
  if (!frac) return whole;
  let out = "";
  if (int !== "0") out = frac.slice(0, 4);
  else {
    const lead = frac.match(/^0*/)![0].length;
    out = frac.slice(0, lead + 4);
  }
  out = out.replace(/0+$/, "");
  return out ? `${whole}.${out}` : whole;
}

/** "just now", "12s ago", "4 min ago", "3 h ago", "2 d ago". */
export function ago(iso: string | number, now: number): string {
  const t = typeof iso === "number" ? iso : Date.parse(iso);
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

export const fmtInt = (n: number) => n.toLocaleString("en-US");

export function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** The trend's day labels ("Nov 16"), oldest first. */
export function trendDays(t: Trend): string[] {
  const start = Date.parse(`${t.start}T00:00:00Z`);
  return t.counts.map((_, i) => new Date(start + i * 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }));
}
