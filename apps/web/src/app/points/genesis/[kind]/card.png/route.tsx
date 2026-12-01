import { readFile } from "node:fs/promises";
import { ImageResponse } from "next/og";
import { GENESIS_ART_SIZE, GENESIS_ART_TEXT } from "../../../genesis-art";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ kind: "ranked" }, { kind: "draw" }];
}

export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (kind !== "ranked" && kind !== "draw") return new Response(null, { status: 404 });

  const [photo, tag] = await Promise.all([
    readFile(`${process.cwd()}/public/img/hero.jpg`, "base64"),
    readFile(`${process.cwd()}/public/logo/icon-192.png`, "base64"),
  ]);
  const ink = kind === "ranked" ? "#fbc86e" : "#ebdfc2";
  const rim = kind === "ranked" ? "rgba(240,174,60,.55)" : "rgba(233,219,191,.48)";
  const cover = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 } as const;

  /* eslint-disable @next/next/no-img-element -- ImageResponse rasterizes the embedded assets. */
  return new ImageResponse(
    <div style={{ display: "flex", width: "100%", height: "100%", position: "relative", background: "#17120d", color: "#f5f2ea" }}>
      <img alt="" src={`data:image/jpeg;base64,${photo}`} width={1210} height={683} style={{ position: "absolute", top: 0, right: -70 }} />
      <div style={{ ...cover, backgroundImage: "linear-gradient(90deg, #15110d 4%, rgba(21,17,13,.93) 28%, rgba(21,17,13,.20) 64%, rgba(21,17,13,.10) 100%)" }} />
      <div style={{ ...cover, backgroundImage: "linear-gradient(180deg, rgba(21,17,13,.10) 32%, rgba(21,17,13,.82) 100%)" }} />
      <div style={{ display: "flex", position: "absolute", top: 16, right: 16, bottom: 16, left: 16, border: `2px solid ${rim}`, borderRadius: 33 }} />
      <div style={{ display: "flex", position: "absolute", top: 26, right: 26, bottom: 26, left: 26, border: "1px solid rgba(245,242,234,.16)", borderRadius: 25 }} />

      <div style={{ display: "flex", position: "absolute", top: 66, left: 68, right: 68, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 32, fontWeight: 700 }}>
          <img alt="" src={`data:image/png;base64,${tag}`} width={50} height={50} style={{ borderRadius: 12 }} />
          <span>JEBI</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", color: "#e9dfcb", fontSize: 21 }}>
          <span style={{ borderRadius: "50%", background: ink, width: 9, height: 9, marginRight: 11 }} />GIWA Sepolia
        </div>
      </div>

      <div style={{ display: "flex", position: "absolute", top: 225, left: 71, flexDirection: "column", alignItems: "flex-start" }}>
        <span style={{ color: ink, fontSize: 23, letterSpacing: 5, textTransform: "uppercase" }}>Season One</span>
        <span style={{ color: "#fff3de", fontSize: 120, letterSpacing: -6, lineHeight: 1.1, fontWeight: 700 }}>Genesis</span>
        <span style={{ color: "#d9c7a7", fontSize: 30, marginTop: 14 }}>Soulbound achievement</span>
      </div>

      <div style={{ display: "flex", position: "absolute", left: 70, right: 70, bottom: 65, alignItems: "center", justifyContent: "space-between", borderTop: `1px solid ${rim}`, paddingTop: 24 }}>
        <span style={{ display: "flex", border: `1px solid ${rim}`, borderRadius: 11, padding: "9px 16px", fontSize: 23, color: ink }}>{GENESIS_ART_TEXT[kind]}</span>
        <span style={{ fontSize: 22, color: "#d9c7a7" }}>jebi.app</span>
      </div>
    </div>,
    GENESIS_ART_SIZE,
  );
}
