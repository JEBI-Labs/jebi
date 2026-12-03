import { errorReply, json, options, rateLimit } from "@/lib/http";
import { readCardSpotlight } from "@/lib/moi-spotlight";
import { CONFIG } from "@/lib/server-config";

export const OPTIONS = options;

export async function GET(req: Request) {
  try {
    rateLimit(req, "moi-spotlight", "read");
    return json({ cards: await readCardSpotlight(CONFIG.featured.exclude) });
  } catch (error) {
    return errorReply(error, "moi-spotlight");
  }
}
