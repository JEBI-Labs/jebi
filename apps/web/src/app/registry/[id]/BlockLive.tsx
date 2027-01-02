"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "../../_components/ui/Icon";
import { Address } from "../../_components/ui/bits";
import { LiveStatus, RetryButton, SourceNotes, useNow } from "../../_components/stats/LiveStatus";
import { TrendChart } from "../../_components/stats/Trend";
import { AmountList, StatTiles, TotalsSkeleton } from "../../_components/stats/StatBits";
import { CountUp, RowsSkeleton } from "../../_components/ui/bits";
import { useArrival } from "../../_components/stats/useArrival";
import { explorerTxUrlFor, shortAddress } from "../../_lib/site";
import { POLL_MS, ago, fmtDateTime, fmtInt, formatAmount, getJson, type BlockStatsAnswer } from "../../_lib/stats-client";

/** The live half of a block's page: figures, trend, amounts, recent runs and the cards using it. */
export function BlockLive({ id, name, measured }: { id: string; name: string; measured: "router" | "ledger" }) {
  const q = useQuery({
    queryKey: ["stats", "block", id],
    queryFn: () => getJson<BlockStatsAnswer>(`/api/stats/blocks/${encodeURIComponent(id)}`),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
    retry: 1,
  });
  const now = useNow(15_000);
  const [allRuns, setAllRuns] = useState(false);
  const [runsRef] = useArrival<HTMLUListElement>(!!q.data);
  const [cardsRef] = useArrival<HTMLUListElement>(!!q.data);
  const b = q.data?.block;
  const recent = b ? (allRuns ? b.recent : b.recent.slice(0, 8)) : [];

  if (q.isError && !b) {
    return (
      <div className="callout callout-danger items-center self-start" role="alert">
        <Icon name="alert" />
        <span className="flex-1">The figures for this block could not be loaded. {(q.error as Error).message}</span>
        <RetryButton busy={q.isFetching} onClick={() => q.refetch()} />
      </div>
    );
  }

  return (
    <div className="min-w-0">
      <LiveStatus source={q.data?.source} fetching={q.isFetching} onRefresh={() => q.refetch()} failed={q.isError} />
      <SourceNotes source={q.data?.source} refreshFailed={q.isError && !!b} />

      <section aria-labelledby="figures" className="mt-8">
        <h2 id="figures" className="sr-only">Figures</h2>
        {!b ? <TotalsSkeleton /> : (
          <StatTiles items={[
            { label: "Runs", value: <CountUp value={b.runs.total} from={0} />, sub: b.lastRun ? `last ${ago(b.lastRun.at, now)}` : "none yet" },
            { label: "Last 24 h", value: <CountUp value={b.runs.last24h} from={0} /> },
            { label: "Last 7 days", value: <CountUp value={b.runs.last7d} from={0} /> },
            { label: "Wallets", value: <CountUp value={b.wallets} from={0} />, sub: "that ran it" },
          ]} />
        )}
      </section>

      {b && b.runs.total === 0 ? (
        <div className="panel panel-pad mt-8 flex flex-col items-start gap-4" data-testid="no-runs">
          <p className="h-item">No runs yet</p>
          <p className="text-[15px] text-text-muted">
            Nobody has run {name} from a card yet. {b.cards.count > 0
              ? `${b.cards.count} ${b.cards.count === 1 ? "card uses" : "cards use"} it; share one, or compose your own.`
              : "Compose the first card with it and share the link."}
          </p>
          <Link className="btn btn-light btn-sm" href={`/compose?blocks=${encodeURIComponent(id)}`}>Compose a card</Link>
        </div>
      ) : (
        <section aria-label="Trend" className="mt-10">
          {!b ? <div className="skeleton h-[201px] w-full" /> : <TrendChart trend={b.trend} />}
        </section>
      )}

      <section aria-labelledby="amounts" className="mt-10">
        <h2 id="amounts" className="h-item">Amounts</h2>
        {measured === "ledger" ? (
          <p className="mt-2 text-[15px] text-text-muted" data-testid="not-measured">
            Not measured. This block is called directly, not through JebiRouter, so it carries no commission and JEBI does
            not see what it moved. Its runs are counted from verified runs (transactions checked for points).
          </p>
        ) : !b ? <div className="mt-3"><RowsSkeleton rows={2} label="Loading amounts" /></div>
          : b.amounts.length === 0 ? <p className="mt-2 text-[15px] text-text-muted">Nothing has been routed through JebiRouter for this block yet.</p>
            : <AmountList amounts={b.amounts} className="mt-3" />}
        {b && measured === "router" && b.runs.ledger > 0 && (
          <p className="mt-3 text-[13px] text-text-subtle">
            {b.runs.ledger} of the runs did not go through the current JebiRouter (a sponsored call, or a retired router), so they have no amount.
          </p>
        )}
      </section>

      <section aria-labelledby="recent" className="mt-10">
        <h2 id="recent" className="h-item">Recent runs</h2>
        {!b ? <div className="mt-3"><RowsSkeleton rows={4} label="Loading recent runs" /></div>
          : b.recent.length === 0 ? <p className="mt-2 text-[15px] text-text-muted">None yet.</p> : (
            <ul ref={runsRef} className="row-list mt-3" data-testid="recent-runs">
              {recent.map((r) => (
                <li key={`${r.txHash}-${r.at}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-[14px]">
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-x-3">
                      <time dateTime={r.at} title={fmtDateTime(r.at)} className="text-text">{ago(r.at, now)}</time>
                      <Address value={r.wallet} />
                    </span>
                    <span className="meta mt-1.5 block">
                      {r.shortId ? <span><Link className="link" href={`/b/${r.shortId}`}>Card {r.shortId}</Link></span> : <span>No JEBI card</span>}
                      <span>{r.source === "router" ? "JebiRouter" : "Verified run"}</span>
                    </span>
                  </span>
                  <span className="flex items-center gap-4">
                    {r.amount && BigInt(r.amount.spent) > 0n && <span className="num text-text-muted">{formatAmount(r.amount.spent, r.amount.decimals)} {r.amount.symbol}</span>}
                    <a className="addr" href={explorerTxUrlFor(r.txHash, r.chainId)} target="_blank" rel="noopener noreferrer" aria-label={`Transaction ${r.txHash} in the explorer`}>
                      {shortAddress(r.txHash)}
                    </a>
                  </span>
                </li>
              ))}
            </ul>
          )}
        {b && b.recent.length > 8 && (
          <button type="button" className="btn btn-quiet btn-sm mt-3" aria-expanded={allRuns} onClick={() => setAllRuns((v) => !v)}>
            {allRuns ? "Show fewer" : `Show ${b.recent.length - 8} more`}
          </button>
        )}
      </section>

      <section aria-labelledby="cards" className="mt-10">
        <h2 id="cards" className="h-item">Cards using this block</h2>
        {!b ? <div className="mt-3"><RowsSkeleton rows={3} label="Loading cards" /></div>
          : b.allCards.length === 0 ? <p className="mt-2 text-[15px] text-text-muted">No card uses it yet.</p> : (
            <ul ref={cardsRef} className="row-list mt-3" data-testid="block-cards">
              {[...b.allCards].sort((x, y) => y.runs - x.runs).slice(0, 20).map((c) => (
                <li key={c.shortId} className="flex items-center justify-between gap-4 py-3 text-[15px]">
                  <Link className="link min-w-0 truncate" href={`/b/${c.shortId}`}>{c.title}</Link>
                  <span className="num flex-none text-[13px] text-text-muted">{fmtInt(c.runs)} {c.runs === 1 ? "run" : "runs"}</span>
                </li>
              ))}
            </ul>
          )}
        {b && b.allCards.length > 20 && <p className="mt-2 text-[13px] text-text-subtle">Showing the 20 most run of {b.allCards.length} cards.</p>}
      </section>

      <p className="mt-10 text-[13px] text-text-subtle">
        {measured === "router"
          ? "Measured from JebiRouter events on GIWA Sepolia testnet."
          : "Counted from verified runs on GIWA Sepolia testnet; JebiRouter events cover only routed blocks."}
      </p>
    </div>
  );
}
