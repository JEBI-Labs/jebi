"use client";

import Link from "next/link";
import type { CallGetResponse } from "@jebi/core";
import { RunnableCard } from "../../_components/RunnableCard";
import { CardDetails } from "../../_components/CardDetails";

/** The card's own page: the detail view of the card, its trust summary and sharing. */
export function BakClient({
  meta, shortId, executions, createdAt,
}: {
  meta: CallGetResponse;
  shortId: string;
  executions: number;
  createdAt: string;
}) {
  return (
    <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:gap-16">
      <div className="mx-auto w-full max-w-[420px]">
        <RunnableCard meta={meta} showComposeNudge detail openLink={false} />
      </div>
      <div className="flex min-w-0 flex-col gap-10">
        <section aria-labelledby="card-title">
          <h1 id="card-title" className="h-page">{meta.title}</h1>
          <p className="lede mt-4" style={{ maxWidth: "44rem" }}>{meta.description}</p>
        </section>
        <section aria-labelledby="trust-title" className="max-w-2xl">
          <h2 id="trust-title" className="h-item mb-2">Trust and details</h2>
          <CardDetails shortId={shortId} meta={meta} executions={executions} createdAt={createdAt} />
        </section>
        <section className="panel panel-pad flex max-w-2xl flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="h-item">Make your own card</h2>
            <p className="mt-1 text-[14px] text-text-muted">Compose from verified blocks and earn when people run it.</p>
          </div>
          <Link href="/compose" className="btn btn-quiet btn-sm">Compose a card</Link>
        </section>
      </div>
    </div>
  );
}
