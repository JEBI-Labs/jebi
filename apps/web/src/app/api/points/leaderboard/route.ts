import { isPartner } from "@/lib/partners";
import type { NextRequest } from "next/server";
import { errorReply, fail, json, options, rateLimit } from "@/lib/http";
import { readMoiBadges } from "@/lib/moi-badges";
import { parseLimit } from "@/lib/cards";
import { readAllTimeLeaderboard } from "@/lib/moi-ranking";
import { readGenesisLeaderboard } from "@/lib/moi-season";

export const OPTIONS = options;

/** GET /api/points/leaderboard retains its top-N shape; page and scope opt into the paged board. */
export async function GET(req: NextRequest) {
  try {
    rateLimit(req, "points", "read");
    const params = req.nextUrl.searchParams;
    const scope = params.get("scope") ?? "all";
    if (scope !== "all" && scope !== "genesis") return fail("invalid scope");
    const rawPage = params.get("page");
    const page = Number(rawPage ?? "1");
    if (rawPage !== null && (!/^\d+$/.test(rawPage) || !Number.isSafeInteger(page) || page < 1)) return fail("invalid page");
    let limit: number;
    try {
      limit = parseLimit(params.get("limit"), 20, 100);
    } catch (error) {
      return fail((error as Error).message);
    }
    const { leaderboard, pagination } = await (scope === "genesis" ? readGenesisLeaderboard : readAllTimeLeaderboard)(page, limit);
    const badges = params.get("badges") === "1" ? await readMoiBadges(leaderboard.map((row) => row.account)) : undefined;

    // JEBI Partners on this page (JEBI_VERIFIED_CREATORS), lowercase; absent when none.
    const partners = leaderboard.map((row) => row.account.toLowerCase()).filter((a) => isPartner(a));
    return json({
      leaderboard,
      ...(badges && { badges }),
      ...(partners.length > 0 && { partners }),
      ...((rawPage !== null || params.has("scope")) && { pagination }),
    });
  } catch (error) {
    return errorReply(error, "points-leaderboard");
  }
}
