/** Telling the server how a run started from a chat went (POST /api/chat-runs), one step at a time. */
import type { CardStepOver } from "../../../_components/RunnableCard";

export type RunReport = CardStepOver | { opHash: string } | Record<string, never>;

/** The server answers 409 until the block is final, which takes a few seconds on GIWA and longer on Sepolia. */
const TRIES = 20;
const pause = (try_: number) => Math.min(1500 + try_ * 500, 6000);

/** True once the server has it. False when it refused, or could not be reached for about two minutes. */
export async function reportStep(
  run: string, card: string, step: RunReport,
  fetchFn: typeof fetch = (...a) => fetch(...a), sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
): Promise<boolean> {
  for (let i = 0; i < TRIES; i++) {
    if (i) await sleep(pause(i));
    try {
      const res = await fetchFn("/api/chat-runs", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ run, card, ...step }), keepalive: true,
      });
      if (res.ok) return true;
      if (res.status !== 409 && res.status !== 429 && res.status < 500) return false;
    } catch { /* offline: try again */ }
  }
  return false;
}
