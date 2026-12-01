import { isAddress } from "viem";
import { parseLimit } from "@/lib/cards";
import { errorReply, fail, json, options, rateLimit, readJson } from "@/lib/http";
import { isAdmin } from "@/lib/images";
import { closeGenesisSeason, readGenesisRewards } from "@/lib/moi-season";

export const OPTIONS = options;

export async function GET(req: Request) {
  try {
    rateLimit(req, "moi-rewards", "read");
    const query = new URL(req.url).searchParams;
    const account = query.get("account");
    if (account && !isAddress(account, { strict: false })) return fail("invalid wallet address");
    let limit: number;
    try {
      limit = parseLimit(query.get("limit"), 20, 100);
    } catch (error) {
      return fail((error as Error).message);
    }
    return json(await readGenesisRewards(account?.toLowerCase(), limit));
  } catch (error) {
    return errorReply(error, "moi-rewards");
  }
}

export async function POST(req: Request) {
  try {
    rateLimit(req, "moi-rewards-admin", "write");
    if (!isAdmin(req.headers.get("authorization"), process.env.JEBI_ADMIN_TOKEN)) return fail("unauthorized", 401);
    const body = await readJson<{ action?: string } | null>(req);
    if (body?.action !== "close") return fail("invalid season action");
    const result = await closeGenesisSeason();
    return json(result, result.finalizedAt ? 200 : 202, { "Cache-Control": "no-store" });
  } catch (error) {
    return errorReply(error, "moi-rewards-admin");
  }
}
