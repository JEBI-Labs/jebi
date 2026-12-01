import { isAddress } from "viem";
import { errorReply, fail, json, options, rateLimit } from "@/lib/http";
import { readMoiStanding } from "@/lib/moi-ranking";

export const OPTIONS = options;

export async function GET(req: Request, { params }: { params: Promise<{ account: string }> }) {
  try {
    rateLimit(req, "points-rank", "read");
    const { account } = await params;
    if (!isAddress(account, { strict: false })) return fail("invalid wallet address");
    return json({ standing: await readMoiStanding(account) });
  } catch (error) {
    return errorReply(error, "points-rank");
  }
}
