import { readFile } from "node:fs/promises";
import { ImageResponse } from "next/og";
import { shortAddress } from "@/app/_lib/site";
import { rateLimit } from "@/lib/http";
import { readMoiBadges } from "@/lib/moi-badges";
import { BADGE_THEME } from "../../../badge-theme";
import { Icon } from "@/app/_components/ui/Icon";
import { BADGE_LABELS } from "../../../reward-types";
import { readMoiStanding } from "@/lib/moi-ranking";
import { formatMoiRank, RANK_CARD_SIZE } from "../../../rank-card";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ account: string }> }) {
  try {
    rateLimit(request, "points-rank-card", "read");
  } catch {
    return new Response("Too many requests", { status: 429 });
  }
  const standing = await readMoiStanding((await params).account);
  if (!standing) return new Response("Rank not found", { status: 404 });

  const [art, logo, badges] = await Promise.all([
    readFile(`${process.cwd()}/public/img/hero.jpg`, "base64"),
    readFile(`${process.cwd()}/public/logo/icon-192.png`, "base64"),
    readMoiBadges([standing.account]),
  ]);
  const rank = formatMoiRank(standing.rank);
  const points = standing.points.toLocaleString("en-US");

  /* eslint-disable @next/next/no-img-element -- ImageResponse rasterizes the embedded assets. */
  return new ImageResponse(
    <div style={{ display: "flex", width: "100%", height: "100%", background: "#100e0b", color: "#f5f2ea", position: "relative" }}>
      <img alt="" src={`data:image/jpeg;base64,${art}`} width={1200} height={678} style={{ position: "absolute", top: -30, right: 0 }} />
      <div style={{
        position: "absolute", top: 0, right: 0, bottom: 0, left: 0,
        backgroundImage: "linear-gradient(90deg, rgba(18,15,11,.80) 3%, rgba(18,15,11,.48) 37%, rgba(18,15,11,.08) 66%, rgba(18,15,11,.04) 100%)",
      }} />
      <div style={{
        position: "absolute", top: 0, right: 0, bottom: 0, left: 0,
        backgroundImage: "linear-gradient(180deg, rgba(18,15,11,0) 45%, rgba(18,15,11,.64) 100%)",
      }} />
      <div style={{ display: "flex", position: "absolute", top: 24, right: 24, bottom: 24, left: 24, border: "1px solid rgba(245,242,234,.25)", borderRadius: 25 }} />
      <div style={{ display: "flex", position: "absolute", top: 62, left: 70, right: 70, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 34, fontWeight: 700 }}>
          <img alt="" src={`data:image/png;base64,${logo}`} width={48} height={48} style={{ borderRadius: 12 }} />
          <span>JEBI</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", color: "#f5f2ea", fontSize: 21 }}>
          <span style={{ width: 10, height: 10, marginRight: 10, borderRadius: "50%", background: "#f0ae3c" }} />GIWA Sepolia
        </div>
      </div>
      <div style={{ display: "flex", position: "absolute", top: 175, left: 70, flexDirection: "column" }}>
        <span style={{ color: "#e1d6bf", fontSize: 29 }}>MOI leaderboard</span>
        <span style={{ fontSize: standing.rank === null || rank.length > 8 ? 84 : 124, fontWeight: 700, lineHeight: 1.12, color: "#ffbc56" }}>{rank}</span>
        <span style={{ marginTop: 17, color: "#f5f2ea", fontSize: 34 }}>{points} MOI</span>
      </div>
      <div style={{ display: "flex", position: "absolute", left: 70, bottom: 140, gap: 10 }}>
        {badges[standing.account]?.map((badge) => {
          const { icon, ink, rim, fill } = BADGE_THEME[badge];
          return (
            <span key={badge} style={{
              display: "flex", alignItems: "center", gap: 7, padding: "7px 10px", borderRadius: 10,
              fontSize: 18, color: ink, border: `1px solid ${rim}`, backgroundColor: fill,
            }}><Icon name={icon} size={17} />{BADGE_LABELS[badge]}</span>
          );
        })}
      </div>
      <div style={{
        display: "flex", position: "absolute", left: 70, right: 70, bottom: 58, justifyContent: "space-between",
        borderTop: "1px solid rgba(245,242,234,.25)", paddingTop: 23, color: "#e1d6bf", fontSize: 23,
      }}>
        <span>{shortAddress(standing.account)}</span><span>jebi.app/points</span>
      </div>
    </div>,
    { ...RANK_CARD_SIZE, headers: { "Cache-Control": "public, max-age=30, s-maxage=60" } },
  );
}
