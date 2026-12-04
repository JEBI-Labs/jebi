"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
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
import { CountUp, RowsSkeleton } from "../_components/ui/bits";
import { useNow } from "../_components/stats/LiveStatus";
import { StatTiles, TotalsSkeleton } from "../_components/stats/StatBits";
import { TrendChart } from "../_components/stats/Trend";
import { Earnings } from "../points/Earnings";

type CreatorCardsStats = CreatorCards & { source: StatsSource };

/** Recent runs: the latest this many are read, and shown a page at a time. */
const RECENT = 50;
const RUNS_PER_PAGE = 5;
/** One recent-run row's height (two lines and py-2.5): a short last page keeps the panel's height. */
const RUN_ROW_PX = 59;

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
        <h1 className="h-page dash-in" style={{ "--i": 0 } as React.CSSProperties}>Dashboard</h1>
        <p className="lede dash-in mt-3" style={{ "--i": 1 } as React.CSSProperties}>How your cards are doing.</p>
        {viewAccount && (
          <p className="callout dash-in mt-6 max-w-2xl" style={{ "--i": 2 } as React.CSSProperties} data-testid="viewing-other">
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
        <ConnectSkeleton />
      ) : !address ? (
        <section className="dash-in mt-10 grid max-w-xl justify-items-start gap-4" style={{ "--i": 2 } as React.CSSProperties} aria-label="Connect a wallet">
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
          <StatTiles className="dash-tiles" items={[
            { label: "Cards", value: <CountUp value={t.cards} from={0} />, sub: "published" },
            { label: "Runs", value: <CountUp value={t.runs} from={0} />, sub: `${fmtInt(t.last7d)} in the last 7 days` },
            { label: "Runners", value: <CountUp value={t.runners} from={0} />, sub: "excluding the creator" },
            { label: "Creator MOI", value: <CountUp value={t.moi} from={0} />, sub: "for runs and new cards" },
          ]} />
        )}
      </section>
      <section aria-label="Runs per day" className="mt-10">
        {!d ? <TrendSkeleton />
          : anyRecent ? <div className="panel panel-pad dash-trend dash-in" style={{ "--i": 2 } as React.CSSProperties}><TrendChart trend={d.trend} /></div>
          : <p className="dash-in text-[14px] text-text-muted" data-testid="trend-empty">No runs in the last 14 days.</p>}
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
      {!d ? <CardsSkeleton />
        : d.cards.length === 0 ? (
          <div className="dash-in mt-4 flex flex-col items-start gap-4" data-testid="no-cards">
            <p className="text-[14px] text-text-muted">No cards published from this wallet yet.</p>
            <Link className="btn btn-light btn-sm btn-touch" href="/compose">Compose a card</Link>
          </div>
        ) : (
          <>
            {/* Phones: one stacked row per card. */}
            <ul className="row-list dash-rows mt-4">
              {d.cards.map((c, i) => (
                <li key={c.shortId} className="dash-row dash-in" style={{ "--i": Math.min(i, 8) } as React.CSSProperties}>
                  <div className="flex items-start justify-between gap-3">
                    <Link href={`/b/${c.shortId}`} className="perf-link dash-title min-w-0 py-2.5">{c.title}</Link>
                    <CopyButton value={`${origin}/b/${c.shortId}`} label="Share" toastTitle="Card link copied" className="btn btn-quiet btn-sm btn-touch flex-none" />
                  </div>
                  <dl className="dash-figs mt-3">
                    <div><dt className="label">Runs</dt><dd className="num"><CountUp value={c.runs} /></dd></div>
                    <div><dt className="label">7 days</dt><dd className="num text-text-muted">{fmtInt(c.last7d)}</dd></div>
                    <div><dt className="label">Runners</dt><dd className="num text-text-muted">{fmtInt(c.runners)}</dd></div>
                    <div><dt className="label">MOI</dt><dd className="num text-text-muted">{fmtInt(c.moi)}</dd></div>
                  </dl>
                  <p className="meta mt-2">
                    {c.earned.length > 0 && <span><span className="num">{earnedText(c.earned)}</span> earned</span>}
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
                  {d.cards.map((c, i) => (
                    <tr key={c.shortId} className="dash-in" style={{ "--i": Math.min(i, 8) } as React.CSSProperties} data-testid="dash-row">
                      <td className="perf-name"><Link href={`/b/${c.shortId}`} className="perf-link">{c.title}</Link></td>
                      <td className="num perf-fig"><CountUp value={c.runs} /></td>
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
  const all = runs.data ? [...runs.data.items].reverse() : [];
  const fresh = useFreshIds(runs.data ? all.map((r) => r.id) : undefined);
  const [page, setPage] = useState(0);
  // After the first page change, rows swap quickly instead of replaying the staggered entrance.
  const [paged, setPaged] = useState(false);
  const go = (to: number) => { if (to < 0 || to >= pages) return; setPaged(true); setPage(to); };
  const pages = Math.max(1, Math.ceil(all.length / RUNS_PER_PAGE));
  const at = Math.min(page, pages - 1);
  const items = all.slice(at * RUNS_PER_PAGE, (at + 1) * RUNS_PER_PAGE);
  return (
    <section aria-labelledby="recent-runs" className="panel points-card">
      <div className="points-card-head">
        <h2 id="recent-runs" className="h-item">Recent runs</h2>
        <span className="meta">By other wallets</span>
      </div>
      {runs.isLoading ? <RowsSkeleton rows={RUNS_PER_PAGE} rowClass="min-h-[59px] py-2.5" label="Loading recent runs" />
        : runs.isError ? (
          <div className="callout callout-danger items-center" role="alert">
            <Icon name="alert" /><span className="flex-1">Recent runs could not be loaded.</span>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => runs.refetch()}>Retry</button>
          </div>
        ) : items.length === 0 ? (
          <p className="text-[14px] text-text-muted">No runs by other wallets in the last 30 days.</p>
        ) : (
          <ul key={at} className="row-list" style={pages > 1 ? { minHeight: RUNS_PER_PAGE * RUN_ROW_PX } : undefined} data-testid="recent-runs">
            {items.map((r, i) => (
              <li key={r.id} className={`dash-run flex items-center justify-between gap-4 py-2.5 text-[14px] ${fresh.has(r.id) ? "dash-new" : paged ? "dash-swap" : "dash-in"}`} style={{ "--i": Math.min(i, 8) } as React.CSSProperties}>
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
      {(runs.isLoading || all.length > 0) && <div className="points-card-foot dash-runs-foot">
        <p className="meta">Runs verified for points in the last 30 days{all.length >= RECENT ? `, latest ${RECENT}` : ""}.</p>
        {runs.isLoading && (
          <div className="dash-pager" aria-hidden="true"><div className="skeleton mr-1.5 h-3 w-16" /><div className="skeleton dash-pager-skel" /><div className="skeleton dash-pager-skel" /></div>
        )}
        {pages > 1 && (
          <nav className="dash-pager" aria-label="Recent runs pages">
            <span className="meta num" aria-live="polite">{at * RUNS_PER_PAGE + 1}–{Math.min(all.length, (at + 1) * RUNS_PER_PAGE)} of {all.length}</span>
            <button type="button" className="btn btn-quiet btn-icon btn-sm" onClick={() => go(at - 1)} aria-disabled={at === 0} aria-label="Newer runs"><Icon name="arrow-left" size={14} /></button>
            <button type="button" className="btn btn-quiet btn-icon btn-sm" onClick={() => go(at + 1)} aria-disabled={at >= pages - 1} aria-label="Older runs"><Icon name="arrow-right" size={14} /></button>
          </nav>
        )}
      </div>}
    </section>
  );
}

/**
 * Ids that appeared after the first load: a run that lands while the page is open is marked (its
 * wash settles to transparent and stays settled), the ones already there on arrival are not.
 */
function useFreshIds(ids: string[] | undefined): Set<string> {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const key = ids?.join(",");
  useEffect(() => {
    if (!ids) return;
    if (!seen.current) { seen.current = new Set(ids); return; }
    const added = ids.filter((id) => !seen.current!.has(id));
    for (const id of ids) seen.current.add(id);
    if (added.length) setFresh((prev) => new Set([...prev, ...added]));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the ids' content
  }, [key]);
  return fresh;
}

/**
 * Before the wallet is known. Most visitors without ?account land on the connect prompt, so the
 * placeholder has its size: two lines of text and the two buttons.
 */
function ConnectSkeleton() {
  return (
    <div className="mt-10 grid max-w-xl justify-items-start gap-4" role="status" aria-label="Loading">
      <div className="grid w-full gap-2"><div className="flex h-6 items-center"><div className="skeleton h-4 w-full" /></div><div className="flex h-6 items-center"><div className="skeleton h-4 w-3/4" /></div><div className="flex h-6 items-center"><div className="skeleton h-4 w-2/5" /></div></div>
      <div className="flex gap-2"><div className="skeleton h-11 w-[150px] rounded-[10px] min-[821px]:h-9" /><div className="skeleton h-11 w-[132px] rounded-[10px] min-[821px]:h-9" /></div>
    </div>
  );
}

/** The chart panel's shape: caption line, then fourteen bar slots on a baseline. */
function TrendSkeleton() {
  const heights = [18, 0, 30, 0, 22, 0, 0, 40, 26, 0, 48, 34, 0, 62];
  return (
    <div className="panel panel-pad" role="status" aria-label="Loading runs per day">
      <div className="flex h-[19.5px] items-center justify-between gap-4"><div className="skeleton h-3 w-44" /><div className="skeleton h-3 w-24" /></div>
      <div className="dash-skel-bars mt-3" aria-hidden="true">
        {heights.map((h, i) => <span key={i} className="skeleton" style={{ height: `${Math.max(h, 3)}%`, opacity: h ? 1 : 0.5 }} />)}
      </div>
      <div className="mt-2 flex h-[18px] items-center justify-between"><div className="skeleton h-3 w-12" /><div className="skeleton h-3 w-10" /></div>
    </div>
  );
}

/** Your cards, loading: stacked rows on phones, the table's columns on wide screens. */
function CardsSkeleton() {
  const rows = [0, 1, 2, 3];
  return (
    <div role="status" aria-label="Loading your cards">
      <ul className="row-list dash-rows mt-4" aria-hidden="true">
        {rows.map((i) => (
          <li key={i} className="dash-row">
            <div className="flex items-start justify-between gap-3"><div className="flex h-11 flex-1 items-center"><div className="skeleton h-5" style={{ width: `${52 + ((i * 17) % 28)}%` }} /></div><div className="skeleton h-11 w-[90px] flex-none rounded-[10px]" /></div>
            <div className="dash-figs mt-3">{[0, 1, 2, 3].map((k) => <div key={k}><div className="flex h-[18px] items-center"><div className="skeleton h-3 w-10" /></div><div className="flex h-[25px] items-center"><div className="skeleton h-5 w-8" /></div></div>)}</div>
            <div className="mt-2 flex h-[19.5px] items-center"><div className="skeleton h-3 w-24" /></div>
          </li>
        ))}
      </ul>
      <div className="dash-table mt-6" aria-hidden="true">
        <div className="dash-skel-head"><div className="skeleton h-3 w-10" /><div className="skeleton ml-auto h-3 w-64" /></div>
        {rows.map((i) => (
          <div key={i} className="dash-skel-row">
            <div className="skeleton h-4" style={{ width: `${22 + ((i * 13) % 18)}%` }} />
            <div className="ml-auto flex items-center gap-8">{[0, 1, 2, 3, 4].map((k) => <div key={k} className="skeleton h-4 w-8" />)}<div className="skeleton h-4 w-14" /><div className="skeleton h-9 w-[90px] rounded-[10px]" /></div>
          </div>
        ))}
      </div>
    </div>
  );
}
