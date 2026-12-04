"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import type { CreatorCardRow, CreatorCards } from "@/lib/stats";
import type { RunsPage } from "@/lib/creator-runs";
import { useWalletUI } from "../_components/wallet";
import { useMounted, useOrigin } from "../_lib/hooks";
import { explorerTxUrlFor, shortAddress } from "../_lib/site";
import { POLL_MS, ago, fmtDateTime, fmtInt, formatAmount, getJson, type EarnedAmount, type StatsSource } from "../_lib/stats-client";
import { CopyButton } from "../_components/CopyButton";
import { Icon } from "../_components/ui/Icon";
import { RowsSkeleton } from "../_components/ui/bits";
import { useNow } from "../_components/stats/LiveStatus";
import { StatTiles, TotalsSkeleton } from "../_components/stats/StatBits";
import { TrendChart } from "../_components/stats/Trend";
import { Earnings } from "../points/Earnings";

type CreatorCardsStats = CreatorCards & { source: StatsSource };

/** Recent runs shown under the table. */
const RECENT = 10;

const earnedText = (earned: EarnedAmount[]) => earned.map((e) => `${formatAmount(e.amount, e.decimals)} ${e.symbol}`).join(", ");

export function DashboardClient({ viewAccount, invalidAccount }: { viewAccount?: string; invalidAccount?: boolean }) {
  const { address: connected } = useAccount();
  const { connectWallet } = useWalletUI();
  const [connecting, setConnecting] = useState(false);
  const mounted = useMounted();
  // The wallet on show: ?account= when given, else the connected one.
  const address = viewAccount ?? (mounted ? connected : undefined);
  const own = !!connected && !!address && connected.toLowerCase() === address.toLowerCase();
  const account = address?.toLowerCase();
  const connect = async () => {
    setConnecting(true);
    await connectWallet();
    setConnecting(false);
  };

  const stats = useQuery({
    queryKey: ["stats", "creator-cards", account],
    queryFn: () => getJson<CreatorCardsStats>(`/api/stats/creators/${account}/cards`),
    enabled: !!account,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
    retry: 1,
  });

  return (
    <div className="container-page page">
      <header>
        <h1 className="h-page">Dashboard</h1>
        <p className="lede mt-3">How your cards are doing.</p>
        {viewAccount && (
          <p className="callout mt-6 max-w-2xl" data-testid="viewing-other">
            <Icon name="info" />
            <span>
              {own ? <>This is your connected wallet, <span className="num">{shortAddress(viewAccount)}</span>.</>
                : <>Viewing <span className="num">{shortAddress(viewAccount)}</span>, read only. <Link className="link" href="/dashboard">Show my wallet</Link></>}
            </span>
          </p>
        )}
        {invalidAccount && (
          <p className="callout callout-warn mt-6 max-w-2xl" role="alert"><Icon name="warn" /><span>That link has no valid wallet address. Showing your own wallet instead.</span></p>
        )}
      </header>

      {!mounted && !viewAccount ? (
        <div className="mt-10"><TotalsSkeleton /></div>
      ) : !address ? (
        <section className="mt-10 grid max-w-xl justify-items-start gap-4" aria-label="Connect a wallet">
          <p className="text-[15px] leading-6 text-text-muted">
            Connect the wallet you publish cards with to see their runs, the wallets that ran them, the MOI you were credited and the commission they earned.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-light btn-sm btn-touch" aria-busy={connecting} onClick={connect}>
              {connecting && <span className="spinner" aria-hidden="true" />}
              {connecting ? "Connecting…" : "Connect wallet"}
            </button>
            <Link className="btn btn-quiet btn-sm btn-touch" href="/compose">Compose a card</Link>
          </div>
        </section>
      ) : (
        <>
          <Overview stats={stats} />
          <CardsSection stats={stats} />
          <div className="dash-pair mt-12">
            <section aria-labelledby="earnings-title" className="panel points-card points-earnings" id="earnings">
              <div className="points-card-head"><h2 id="earnings-title" className="h-item">Creator earnings</h2></div>
              <Earnings account={address} canWithdraw={own} onConnect={connect} />
            </section>
            <RecentRuns account={account!} />
          </div>
        </>
      )}
    </div>
  );
}

type StatsQuery = ReturnType<typeof useQuery<CreatorCardsStats>>;

function Overview({ stats }: { stats: StatsQuery }) {
  const d = stats.data;
  if (stats.isError && !d) {
    return (
      <div className="callout callout-danger mt-10 items-center" role="alert">
        <Icon name="alert" />
        <span className="flex-1">Your card figures could not be loaded. {(stats.error as Error).message}</span>
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => stats.refetch()}>Retry</button>
      </div>
    );
  }
  const t = d?.totals;
  // No cards: the cards section says so, four zeros and an empty chart would add nothing.
  if (t && t.cards === 0) return null;
  const anyRecent = !!d && d.trend.counts.some((c) => c > 0);
  return (
    <>
      <section aria-labelledby="totals" className="mt-10">
        <h2 id="totals" className="sr-only">Totals</h2>
        {!t ? <TotalsSkeleton /> : (
          <StatTiles items={[
            { label: "Cards", value: fmtInt(t.cards), sub: "published" },
            { label: "Runs", value: fmtInt(t.runs), sub: `${fmtInt(t.last7d)} in the last 7 days` },
            { label: "Runners", value: fmtInt(t.runners), sub: "excluding the creator" },
            { label: "Creator MOI", value: fmtInt(t.moi), sub: "for runs and new cards" },
          ]} />
        )}
      </section>
      <section aria-label="Runs per day" className="mt-10">
        {!d ? <div className="skeleton h-40 w-full" />
          : anyRecent ? <div className="panel panel-pad"><TrendChart trend={d.trend} /></div>
          : <p className="text-[14px] text-text-muted" data-testid="trend-empty">No runs in the last 14 days.</p>}
      </section>
    </>
  );
}

function CardsSection({ stats }: { stats: StatsQuery }) {
  const now = useNow(15_000);
  const origin = useOrigin();
  const d = stats.data;
  if (stats.isError && !d) return null;
  return (
    <section aria-labelledby="your-cards" className="mt-12">
      <h2 id="your-cards" className="h-section">Your cards</h2>
      {!d ? <div className="mt-5"><RowsSkeleton rows={4} label="Loading your cards" /></div>
        : d.cards.length === 0 ? (
          <div className="mt-4 flex flex-col items-start gap-4" data-testid="no-cards">
            <p className="text-[14px] text-text-muted">No cards published from this wallet yet.</p>
            <Link className="btn btn-light btn-sm btn-touch" href="/compose">Compose a card</Link>
          </div>
        ) : (
          <>
            {/* Phones: one stacked row per card. */}
            <ul className="row-list dash-rows mt-4">
              {d.cards.map((c) => (
                <li key={c.shortId} className="dash-row">
                  <div className="flex items-start justify-between gap-3">
                    <Link href={`/b/${c.shortId}`} className="perf-link dash-title min-w-0 pt-2.5">{c.title}</Link>
                    <CopyButton value={`${origin}/b/${c.shortId}`} label="Share" toastTitle="Card link copied" className="btn btn-quiet btn-sm btn-touch flex-none" />
                  </div>
                  <dl className="dash-figs mt-3">
                    <div><dt className="label">Runs</dt><dd className="num">{fmtInt(c.runs)}</dd></div>
                    <div><dt className="label">7 days</dt><dd className="num text-text-muted">{fmtInt(c.last7d)}</dd></div>
                    <div><dt className="label">Runners</dt><dd className="num text-text-muted">{fmtInt(c.runners)}</dd></div>
                    <div><dt className="label">MOI</dt><dd className="num text-text-muted">{fmtInt(c.moi)}</dd></div>
                  </dl>
                  <p className="meta mt-2">
                    {c.earned.length ? <span><span className="num">{earnedText(c.earned)}</span> earned</span> : <span>No commission yet</span>}
                    <span><LastRun c={c} now={now} /></span>
                  </p>
                </li>
              ))}
            </ul>

            {/* Wide screens: a table. */}
            <div className="dash-table mt-6">
              <table className="perf">
                <caption className="sr-only">Figures per card, most runs first.</caption>
                <thead>
                  <tr>
                    <th scope="col" style={{ textAlign: "left" }}>Card</th>
                    <th scope="col">Runs</th>
                    <th scope="col">7 days</th>
                    <th scope="col">Runners</th>
                    <th scope="col">Earned</th>
                    <th scope="col">MOI</th>
                    <th scope="col">Last run</th>
                    <th scope="col"><span className="sr-only">Share</span></th>
                  </tr>
                </thead>
                <tbody>
                  {d.cards.map((c) => (
                    <tr key={c.shortId} data-testid="dash-row">
                      <td className="perf-name"><Link href={`/b/${c.shortId}`} className="perf-link">{c.title}</Link></td>
                      <td className="num perf-fig">{fmtInt(c.runs)}</td>
                      <td className="num perf-fig text-text-muted">{fmtInt(c.last7d)}</td>
                      <td className="num perf-fig text-text-muted">{fmtInt(c.runners)}</td>
                      <td className="perf-amt">
                        {c.earned.length ? (
                          <span className="flex flex-col gap-0.5">
                            {c.earned.map((e) => <span key={e.asset} className="num whitespace-nowrap">{formatAmount(e.amount, e.decimals)} <span className="text-text-subtle">{e.symbol}</span></span>)}
                          </span>
                        ) : <span className="text-text-subtle">—</span>}
                      </td>
                      <td className="num perf-fig text-text-muted">{fmtInt(c.moi)}</td>
                      <td className="perf-when"><LastRun c={c} now={now} /></td>
                      <td className="dash-share"><CopyButton value={`${origin}/b/${c.shortId}`} label="Share" toastTitle="Card link copied" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
    </section>
  );
}

function LastRun({ c, now }: { c: CreatorCardRow; now: number }) {
  return c.lastRunAt
    ? <time dateTime={c.lastRunAt} title={fmtDateTime(c.lastRunAt)}>{ago(c.lastRunAt, now)}</time>
    : <span className="text-text-subtle">No runs yet</span>;
}

function RecentRuns({ account }: { account: string }) {
  const now = useNow(15_000);
  const runs = useQuery({
    queryKey: ["points", "runs", account, RECENT],
    queryFn: () => getJson<RunsPage>(`/api/points/runs?account=${account}&limit=${RECENT}`),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    retry: 1,
  });
  // The endpoint pages oldest first; newest first here.
  const items = runs.data ? [...runs.data.items].reverse() : [];
  return (
    <section aria-labelledby="recent-runs" className="panel points-card">
      <div className="points-card-head">
        <h2 id="recent-runs" className="h-item">Recent runs</h2>
        <span className="meta">By other wallets</span>
      </div>
      {runs.isLoading ? <RowsSkeleton rows={4} label="Loading recent runs" />
        : runs.isError ? (
          <div className="callout callout-danger items-center" role="alert">
            <Icon name="alert" /><span className="flex-1">Recent runs could not be loaded.</span>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => runs.refetch()}>Retry</button>
          </div>
        ) : items.length === 0 ? (
          <p className="text-[14px] text-text-muted">No runs by other wallets in the last 30 days.</p>
        ) : (
          <ul className="row-list" data-testid="recent-runs">
            {items.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-4 py-2.5 text-[14px]">
                <span className="min-w-0">
                  <Link className="link block truncate" href={`/b/${r.shortId}`}>{r.title || r.shortId}</Link>
                  <span className="meta block">
                    <time dateTime={r.createdAt} title={fmtDateTime(r.createdAt)}>{ago(r.createdAt, now)}</time>
                    <span><a className="link num" href={explorerTxUrlFor(r.id, r.chainId)} target="_blank" rel="noopener noreferrer">{shortAddress(r.id)}</a></span>
                  </span>
                </span>
                <span className="num shrink-0 text-[13px] text-amber-text">+{fmtInt(r.moi)} MOI</span>
              </li>
            ))}
          </ul>
        )}
      <p className="points-card-foot meta">Runs verified for points in the last 30 days.</p>
    </section>
  );
}
