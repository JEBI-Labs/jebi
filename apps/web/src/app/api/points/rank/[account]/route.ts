import { isPartner } from "@/lib/partners";
import { errorReply, fail, json, options, rateLimit } from "@/lib/http";
import { readMoiStanding } from "@/lib/moi-ranking";

export const OPTIONS = options;

export async function GET(req: Request, { params }: { params: Promise<{ account: string }> }) {
  try {
    rateLimit(req, "points-rank", "read");
    const standing = await readMoiStanding((await params).account);
    return standing ? json({ standing, ...(isPartner(standing.account) && { partner: true }) }) : fail("invalid wallet address");
  } catch (error) {
    return errorReply(error, "points-rank");
  }
}
