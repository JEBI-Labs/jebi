"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "../../_components/ui/Icon";
import { LiveStatus, RetryButton, SourceNotes, useNow } from "../../_components/stats/LiveStatus";
import { Sparkline } from "../../_components/stats/Trend";
import { AmountList, StatTiles, TotalsSkeleton } from "../../_components/stats/StatBits";
import { useArrival } from "../../_components/stats/useArrival";
import { CountUp } from "../../_components/ui/bits";
import { POLL_MS, ago, fmtDateTime, fmtInt, getJson, type BlockRow, type BlocksStats } from "../../_lib/stats-client";

type SortKey = "runs" | "last7d" | "wallets" | "lastRun" | "name";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "runs", label: "Most runs" },
  { key: "last7d", label: "Last 7 days" },
  { key: "wallets", label: "Wallets" },
  { key: "lastRun", label: "Latest run" },
  { key: "name", label: "Name" },
];

function sortValue(b: BlockRow, key: SortKey): number | string {
  switch (key) {
    case "runs": return b.runs.total;
    case "last7d": return b.runs.last7d;
    case "wallets": return b.wallets;
    case "lastRun": return b.lastRun ? Date.parse(b.lastRun.at) : 0;
    case "name": return b.name.toLowerCase();
  }
}

export function sortBlocks(blocks: BlockRow[], key: SortKey, desc: boolean): BlockRow[] {
  return [...blocks].sort((a, b) => {
    const x = sortValue(a, key), y = sortValue(b, key);
    const c = typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number);
    // Ties: more runs first, then by name, so the order never jumps between polls.
    return (desc ? -c : c) || b.runs.total - a.runs.total || a.name.localeCompare(b.name);
  });
}

export function useBlocksStats() {
  return useQuery({
    queryKey: ["stats", "blocks"],
    queryFn: () => getJson<BlocksStats>("/api/stats/blocks"),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
    retry: 1,
  });
}

export function PerformanceClient() {
  const q = useBlocksStats();
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "runs", desc: true });
  const now = useNow(15_000);
  const rows = useMemo(() => (q.data ? sortBlocks(q.data.blocks, sort.key, sort.desc) : []), [q.data, sort]);
  const [tableRef, settleTable] = useArrival<HTMLTableSectionElement>(!!q.data);
  const [cardsRef, settleCards] = useArrival<HTMLUListElement>(!!q.data);
  const order = (next: { key: SortKey; desc: boolean }) => {
    settleTable();
    settleCards();
    setSort(next);
  };
  const pick = (key: SortKey) => order(sort.key === key ? { key, desc: !sort.desc } : { key, desc: key !== "name" });

  if (q.isError && !q.data) {
    return (
      <div className="callout callout-danger mt-10 items-center" role="alert">
        <Icon name="alert" />
        <span className="flex-1">The block figures could not be loaded. {(q.error as Error).message}</span>
        <RetryButton busy={q.isFetching} onClick={() => q.refetch()} />
      </div>
    );
  }

  const d = q.data;
  const anyRuns = !!d && d.totals.runs > 0;

  return (
    <div className="mt-8">
      <LiveStatus source={d?.source} fetching={q.isFetching} onRefresh={() => q.refetch()} failed={q.isError} />
      <SourceNotes source={d?.source} refreshFailed={q.isError && !!d} />

      <section aria-labelledby="totals" className="mt-8">
        <h2 id="totals" className="sr-only">All blocks</h2>
        {!d ? <TotalsSkeleton /> : (
          <>
            <StatTiles items={[
              { label: "Runs", value: <CountUp value={d.totals.runs} from={0} />, sub: `${fmtInt(d.totals.last24h)} in the last 24 h` },
              { label: "Wallets", value: <CountUp value={d.totals.wallets} from={0} />, sub: "that ran a block" },
              { label: "Cards published", value: <CountUp value={d.totals.cardsPublished} from={0} />, sub: `by ${fmtInt(d.totals.creators)} ${d.totals.creators === 1 ? "creator" : "creators"}` },
              { label: "Blocks with runs", value: <CountUp value={d.totals.blocksWithRuns} from={0} />, sub: `of ${d.totals.blocks} registered` },
            ]} />
            {d.amounts.length > 0 && (
              <div className="panel panel-pad mt-4">
                <h3 className="label">Routed through JebiRouter</h3>
                <AmountList amounts={d.amounts} className="mt-3" />
              </div>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="by-block" className="mt-12">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 id="by-block" className="h-section">By block</h2>
          {d && !anyRuns && <p className="text-[14px] text-text-muted">No block has run yet. Figures appear here with the first run.</p>}
        </div>

        {/* Phone: sort chips, then one card per block. */}
        <div className="perf-cards mt-5">
          <div className="filter-chips" role="group" aria-label="Sort blocks">
            {SORTS.map((s) => (
              <button key={s.key} type="button" className="filter-chip" aria-pressed={sort.key === s.key} onClick={() => order({ key: s.key, desc: s.key !== "name" })}>{s.label}</button>
            ))}
          </div>
          {!d ? <CardsSkeleton /> : (
            <ul ref={cardsRef} className="mt-4 flex flex-col gap-3">
              {rows.map((b) => <BlockCard key={b.id} b={b} now={now} />)}
            </ul>
          )}
        </div>

        {/* Wide screens: a sortable table. */}
        <div className="perf-table mt-6">
          <table className="perf" aria-busy={!d || undefined}>
            <caption className="sr-only">Figures per block. Column headers sort the table.</caption>
            <thead>
              <tr>
                <Th label="Block" k="name" sort={sort} onSort={pick} align="left" />
                <Th label="Runs" k="runs" sort={sort} onSort={pick} />
                <Th label="7 days" k="last7d" sort={sort} onSort={pick} />
                <Th label="Wallets" k="wallets" sort={sort} onSort={pick} />
                <th scope="col">Amount routed</th>
                <th scope="col">Commission</th>
                <Th label="Last run" k="lastRun" sort={sort} onSort={pick} />
                <th scope="col"><span className="sr-only">Runs per day, </span>14 days</th>
              </tr>
            </thead>
            <tbody ref={tableRef}>
              {!d ? <RowsSkeleton /> : rows.map((b) => (
                <tr key={b.id} data-testid="perf-row">
                  <td className="perf-name">
                    <Link href={`/registry/${b.id}`} className="perf-link">{b.name}</Link>
                    <span className="block text-[13px] text-text-subtle">{b.project.name}{!b.commission && " · no commission"}</span>
                  </td>
                  <td className="num perf-fig">{fmtInt(b.runs.total)}</td>
                  <td className="num perf-fig text-text-muted">{fmtInt(b.runs.last7d)}</td>
                  <td className="num perf-fig text-text-muted">{fmtInt(b.wallets)}</td>
                  <td className="perf-amt">{b.measured === "ledger" ? <span className="text-text-subtle">Not measured</span> : <AmountList amounts={b.amounts} field="spent" compact empty="None yet" />}</td>
                  <td className="perf-amt">{b.measured === "ledger" ? <span className="text-text-subtle">None</span> : <AmountList amounts={b.amounts} field="commission" compact empty="None yet" />}</td>
                  <td className="perf-when">{b.lastRun ? <time dateTime={b.lastRun.at} title={fmtDateTime(b.lastRun.at)}>{ago(b.lastRun.at, now)}</time> : <span className="text-text-subtle">No runs yet</span>}</td>
                  <td className="perf-spark"><Sparkline trend={b.trend} label={b.name} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="mt-8 max-w-3xl text-[14px] leading-6 text-text-muted" data-testid="measure-note">
        Measured from JebiRouter events on GIWA Sepolia testnet. Blocks that do not go through JebiRouter count verified
        runs (transactions checked for points), so their amounts are not measured. A run is one confirmed call of the block;
        testnet amounts have no market value.
      </p>
    </div>
  );
}

function Th({ label, k, sort, onSort, align = "right" }: { label: string; k: SortKey; sort: { key: SortKey; desc: boolean }; onSort: (k: SortKey) => void; align?: "left" | "right" }) {
  const active = sort.key === k;
  return (
    <th scope="col" aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"} style={{ textAlign: align }}>
      <button type="button" className="perf-sort" data-active={active || undefined} data-align={align} onClick={() => onSort(k)}>
        {label}
        <Icon name={(active ? sort.desc : k !== "name") ? "arrow-down" : "arrow-up"} size={12} />
      </button>
    </th>
  );
}

function BlockCard({ b, now }: { b: BlockRow; now: number }) {
  return (
    <li className="panel perf-card">
      <Link href={`/registry/${b.id}`} className="perf-card-link">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="h-item block">{b.name}</span>
            <span className="block text-[13px] text-text-subtle">{b.project.name}</span>
          </span>
        </span>
        <span className="mt-4 grid grid-cols-3 gap-3">
          <span><span className="num block text-[20px]">{fmtInt(b.runs.total)}</span><span className="label">Runs</span></span>
          <span><span className="num block text-[20px] text-text-muted">{fmtInt(b.runs.last7d)}</span><span className="label">7 days</span></span>
          <span><span className="num block text-[20px] text-text-muted">{fmtInt(b.wallets)}</span><span className="label">Wallets</span></span>
        </span>
        <span className="mt-4 flex items-end justify-between gap-3">
          <span className="min-w-0 text-[13px] text-text-muted">
            {b.measured === "ledger" ? <span className="text-text-subtle">Amounts not measured</span> : <AmountList amounts={b.amounts} field="spent" compact empty="Nothing routed yet" />}
            <span className="block text-text-subtle">{b.lastRun ? `Last run ${ago(b.lastRun.at, now)}` : "No runs yet"}</span>
          </span>
          <Sparkline trend={b.trend} label={b.name} width={96} height={26} />
        </span>
      </Link>
    </li>
  );
}

function RowsSkeleton() {
  return (
    <>
      {Array.from({ length: 8 }, (_, i) => (
        <tr key={i} aria-hidden="true" style={{ "--i": i } as React.CSSProperties}>
          <td className="perf-name"><div className="skeleton h-4" style={{ width: `${50 + ((i * 13) % 35)}%` }} /><div className="skeleton mt-3 h-3 w-20" /></td>
          {[0, 1, 2].map((j) => <td key={j}><div className="skeleton ml-auto h-4 w-8" /></td>)}
          <td><div className="skeleton ml-auto h-4 w-24" /></td>
          <td><div className="skeleton ml-auto h-4 w-20" /></td>
          <td><div className="skeleton ml-auto h-4 w-16" /></td>
          <td><div className="skeleton ml-auto h-7 w-28" /></td>
        </tr>
      ))}
    </>
  );
}

function CardsSkeleton() {
  return (
    <div className="mt-4 flex flex-col gap-3" role="status" aria-label="Loading block figures">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="panel perf-card-skel" style={{ "--i": i } as React.CSSProperties}>
          <div className="skeleton h-5 w-48 max-w-full" /><div className="skeleton mt-2 h-3 w-20" />
          <div className="mt-5 grid grid-cols-3 gap-3">
            {[0, 1, 2].map((j) => <div key={j}><div className="skeleton h-5 w-14" /><div className="skeleton mt-3 h-3 w-12" /></div>)}
          </div>
          <div className="mt-auto flex items-end justify-between gap-3"><div><div className="skeleton h-3 w-24" /><div className="skeleton mt-2 h-3 w-28" /></div><div className="skeleton h-6 w-24" /></div>
        </div>
      ))}
    </div>
  );
}
