import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NONE_RUN, RUN_ID_RE, nextStage, readRun } from "@/lib/chat-run";
import { CardDeleted } from "../CardDeleted";
import { loadMeta } from "../load";
import { RunClient } from "./RunClient";

type Props = { params: Promise<{ shortId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { shortId } = await params;
  const loaded = await loadMeta(shortId);
  return { title: loaded && !loaded.deleted ? `Run: ${loaded.meta.title}` : "Card not found", robots: { index: false }, alternates: { canonical: `/b/${shortId}` } };
}

/**
 * /b/{card}/run?r={run}&amount={amount}: the signing page a chat app's card opens (docs/web.md). Only
 * the card, at the step the run has reached. The amount is a starting value the runner sees and can
 * change; nothing in the link can press a button.
 */
export default async function Page({ params, searchParams }: Props) {
  const [{ shortId }, query] = await Promise.all([params, searchParams]);
  const id = typeof query.r === "string" && RUN_ID_RE.test(query.r) ? query.r : null;
  const amount = typeof query.amount === "string" && /^\d{1,12}(\.\d{1,18})?$/.test(query.amount) ? query.amount : null;
  const found = id ? await readRun(id).catch(() => NONE_RUN) : NONE_RUN;
  const run = found.shortId === shortId ? found : NONE_RUN;
  const loaded = await loadMeta(shortId, nextStage(run));
  if (!loaded) notFound();
  if (loaded.deleted) return <CardDeleted />;
  return (
    <RunClient
      meta={loaded.meta} shortId={shortId} picture={loaded.picture} runId={id} amount={amount} alreadyDone={run.state === "done"}
      {...(loaded.passkey?.runnable && { passkey: loaded.passkey })}
    />
  );
}
