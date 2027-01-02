"use client";

import { PartnerBadge } from "../_components/PartnerBadge";
import Link from "next/link";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Address } from "../_components/ui/bits";
import { Icon } from "../_components/ui/Icon";
import { Segmented } from "../_components/ui/Segmented";
import type { LeaderboardPage, LeaderboardResponse, LeaderboardScope } from "./leaderboard-types";
import { MoiBadges } from "./MoiBadges";
import { RetryButton } from "./RetryButton";
import { arrive } from "./arrive";

const PAGE_SIZE = 6;
const SCOPES = [{ value: "all", label: "All time" }, { value: "genesis", label: "Genesis" }] satisfies { value: LeaderboardScope; label: string }[];
const number = new Intl.NumberFormat("en-US");

export function Leaderboard({ account }: { account?: string }) {
  const [scope, setScope] = useState<LeaderboardScope>("all");
  const [page, setPage] = useState(1);
  // The first rows arrive in turn; after that a page or period swaps quickly instead of replaying it.
  const [turned, setTurned] = useState(false);
  const section = useRef<HTMLElement>(null);
  const board = useQuery({
    queryKey: ["points", "leaderboard", scope, page],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ scope, page: String(page), limit: String(PAGE_SIZE), badges: "1" });
      const res = await fetch(`/api/points/leaderboard?${params}`, { signal });
      if (!res.ok) throw new Error("Could not load the leaderboard");
      return await res.json() as LeaderboardResponse;
    },
    placeholderData: (prior, query) => query?.queryKey[2] === scope ? prior : undefined,
  });

  const data = board.data;
  function goToPage(next: number) {
    if (next === data?.pagination.page) return;
    setTurned(true);
    setPage(next);
    const el = section.current;
    if (el && el.getBoundingClientRect().top < Number.parseFloat(getComputedStyle(el).scrollMarginTop)) {
      el.scrollIntoView({ block: "start" });
    }
  }

  return (
    <section ref={section} id="leaderboard" className="panel points-card points-leaderboard scroll-mt-24" aria-labelledby="board">
      <header className="leaderboard-heading">
        <div>
          <h2 id="board" className="h-item">Leaderboard</h2>
          <p className="meta mt-1">{scope === "all" ? "Total MOI across all activity." : "Card execution and creator MOI earned during Genesis."}</p>
        </div>
        <Segmented label="Leaderboard period" value={scope} options={SCOPES} onChange={(next) => { setTurned(true); setScope(next); setPage(1); }} />
      </header>
      <div className="leaderboard-panel" aria-busy={board.isFetching}>
        {board.isPending ? <LeaderboardSkeleton /> :
          board.isError || !data ? (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2" role="alert">
              <p className="meta">The leaderboard could not be loaded.</p>
              <RetryButton query={board} />
            </div>
          ) : data.leaderboard.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <p className="meta">{scope === "genesis" ? "No wallets have qualified for Genesis rankings." : "Nobody has earned MOI yet."}</p>
              {scope === "all" && <Link className="btn btn-light btn-sm" href="/explore">Browse cards</Link>}
            </div>
          ) : (
            <>
              <table className="leaderboard-table" aria-label={scope === "genesis" ? "Genesis season rankings" : "All-time MOI rankings"}>
                <thead>
                  <tr className="label">
                    <th scope="col" className="leaderboard-rank">Rank</th>
                    <th scope="col">Wallet</th>
                    <th scope="col" className="leaderboard-badges">Badges</th>
                    <th scope="col" className="leaderboard-points">MOI</th>
                  </tr>
                </thead>
                <tbody key={`${scope}-${data.pagination.page}`} ref={turned ? undefined : arrive} className={turned ? "leaderboard-swap" : undefined}>
                  {data.leaderboard.map((row) => {
                    const mine = row.account === account;
                    const badges = data.badges?.[row.account];
                    return (
                      <tr key={row.account} aria-current={mine ? "true" : undefined}>
                        <td className="leaderboard-rank num">{number.format(row.rank)}</td>
                        <td>
                          <span className="leaderboard-wallet"><Address value={row.account} />{data.partners?.includes(row.account.toLowerCase()) && <PartnerBadge compact />}{mine && <span className="meta">You</span>}</span>
                          <MoiBadges badges={badges} className="leaderboard-mobile-badges" />
                        </td>
                        <td className="leaderboard-badges"><MoiBadges badges={badges} /></td>
                        <td className="leaderboard-points num">{number.format(row.points)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <LeaderboardPager data={data} waiting={board.isPlaceholderData} onPage={goToPage} />
            </>
          )}
      </div>
    </section>
  );
}

/** The table's own rows and footer, so the panel keeps its height. */
function LeaderboardSkeleton() {
  return (
    <div role="status" aria-label="Loading the leaderboard">
      <div className="leaderboard-skel-head"><div className="skeleton h-3 w-9" /><div className="skeleton h-3 w-12" /><div className="skeleton h-3 w-9" /></div>
      {Array.from({ length: PAGE_SIZE }, (_, i) => (
        <div key={i} className="leaderboard-skel-row" style={{ "--i": i } as React.CSSProperties}>
          <div className="skeleton h-4 w-4" /><div className="skeleton h-4 w-28" /><div className="skeleton h-4 w-14" />
        </div>
      ))}
      <div className="leaderboard-footer"><div className="flex h-9 items-center"><div className="skeleton h-3 w-32" /></div><div className="skeleton h-9 w-36 rounded-[8px]" /></div>
    </div>
  );
}

function LeaderboardPager({ data, waiting, onPage }: {
  data: LeaderboardPage;
  waiting: boolean;
  onPage: (page: number) => void;
}) {
  const { page, totalPages, total } = data.pagination;
  const first = data.leaderboard[0]!.rank;
  const last = data.leaderboard.at(-1)!.rank;
  const buttons = totalPages > 4
    ? Array.from(new Set([1, Math.max(2, page - 1), page, Math.min(totalPages - 1, page + 1), totalPages])).sort((a, b) => a - b)
    : Array.from({ length: totalPages }, (_, index) => index + 1);
  return (
    <div className="leaderboard-footer">
      <p className="meta num" aria-live="polite">Showing {number.format(first)}–{number.format(last)} of {number.format(total)}</p>
      {totalPages > 1 && (
        <nav className="leaderboard-pages" aria-label="Leaderboard pages">
          <button type="button" aria-label="Previous page" disabled={page <= 1 || waiting} onClick={() => onPage(page - 1)}><Icon name="arrow-left" /></button>
          {buttons.map((numberedPage, index) => (
            <span key={numberedPage} className="leaderboard-page-number">
              {index > 0 && numberedPage > buttons[index - 1]! + 1 && <span aria-hidden="true">…</span>}
              <button
                type="button"
                aria-label={`Page ${numberedPage}`}
                aria-current={numberedPage === page ? "page" : undefined}
                onClick={() => onPage(numberedPage)}
                disabled={waiting}
              >{number.format(numberedPage)}</button>
            </span>
          ))}
          <span className="leaderboard-page-compact num">{page} / {totalPages}</span>
          <button type="button" aria-label="Next page" disabled={page >= totalPages || waiting} onClick={() => onPage(page + 1)}><Icon name="arrow-right" /></button>
        </nav>
      )}
    </div>
  );
}
