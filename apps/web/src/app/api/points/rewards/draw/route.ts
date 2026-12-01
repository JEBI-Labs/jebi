import { errorReply, json, options, rateLimit } from "@/lib/http";
import { readGenesisDraw } from "@/lib/moi-season";

export const OPTIONS = options;

export async function GET(req: Request) {
  try {
    rateLimit(req, "moi-draw", "read");
    return json({ draw: await readGenesisDraw() });
  } catch (error) {
    return errorReply(error, "moi-draw");
  }
}
