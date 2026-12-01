import { errorReply, json, options, rateLimit } from "@/lib/http";
import { readCardSpotlight } from "@/lib/moi-spotlight";

export const OPTIONS = options;

export async function GET(req: Request) {
  try {
    rateLimit(req, "moi-spotlight", "read");
    return json({ cards: await readCardSpotlight() });
  } catch (error) {
    return errorReply(error, "moi-spotlight");
  }
}
