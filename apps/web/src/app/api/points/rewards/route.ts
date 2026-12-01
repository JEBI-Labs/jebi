import { isAddress } from "viem";
import { parseLimit } from "@/lib/cards";
import { errorReply, fail, json, options, rateLimit, readJson } from "@/lib/http";
import { isAdmin } from "@/lib/images";
import { closeGenesisSeason, finalizeGenesisSeason, publishGenesisSbt, readGenesisRewards } from "@/lib/moi-season";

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
    const body = await readJson<{ action?: string; address?: string } | null>(req);
    switch (body?.action) {
      case "close": {
        const season = await closeGenesisSeason();
        return json({ closedAt: season.closedAt });
      }
      case "finalize":
        return json(await finalizeGenesisSeason());
      case "publish": {
        if (typeof body.address !== "string" || !isAddress(body.address, { strict: false })) return fail("invalid contract address");
        const season = await publishGenesisSbt(body.address.toLowerCase() as `0x${string}`);
        return json({ contract: season.claimContract, claimDeadline: season.claimDeadline });
      }
      default:
        return fail("invalid season action");
    }
  } catch (error) {
    return errorReply(error, "moi-rewards-admin");
  }
}
