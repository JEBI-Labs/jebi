"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { POINT_REASON_LABELS, explorerTxUrlFor, shortAddress } from "../_lib/site";
import { usePoints, useWalletUI } from "../_components/wallet";
import { useMounted } from "../_lib/hooks";
import { CountUp, RowsSkeleton } from "../_components/ui/bits";
import { Icon } from "../_components/ui/Icon";
import { useToast } from "../_components/ui/Toast";
import { HeroStage } from "../_components/landing/HeroStage";
import { Earnings } from "./Earnings";
import { MoiProgram, useMoiProgram } from "./MoiProgram";
import { GenesisRewards, useGenesisRewards } from "./GenesisRewards";
import { missionGroups } from "./Missions";
import { MOI_PROGRAM } from "@jebi/core";
import { Leaderboard } from "./Leaderboard";
import { RankShare } from "./RankShare";
import { RetryButton } from "./RetryButton";
import { arrive, fillMeter } from "./arrive";
import { formatMoiRank, type MoiStanding } from "./rank-card";
import type { MoiProgramState } from "@/lib/moi-program";

type PointEvent = NonNullable<ReturnType<typeof usePoints>["data"]>["events"][number];

export function PointsClient({ rules, viewAccount, invalidAccount, origin, invite, requiresX, xAvailable, xOutcome }: {
  rules: { execute: number; creatorExecute: number; cardCreate: number };
  /** ?account=: another wallet, shown read only. */
  viewAccount?: string;
  invalidAccount?: boolean;
  origin: string;
  invite?: string;
  requiresX: boolean;
  xAvailable: boolean;
  xOutcome?: string;
}) {
  const { address: connected, isConnected } = useAccount();
  const { connectWallet } = useWalletUI();
  const [connecting, setConnecting] = useState(false);
  const mountedEarly = useMounted();
  // The wallet on show: ?account= when given, else the connected one.
  const address = viewAccount ?? (mountedEarly ? connected : undefined);
  const own = !!connected && !!address && connected.toLowerCase() === address.toLowerCase();
  const other = !!viewAccount && !own;
  const points = usePoints(address);
  const mounted = mountedEarly;
  const rankAccount = address?.toLowerCase();
  const standing = useQuery({
    queryKey: ["points", "rank", rankAccount],
    enabled: !!rankAccount,
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/points/rank/${rankAccount}`, { signal });
      if (!res.ok) throw new Error("Could not load rank");
      return ((await res.json()) as { standing: MoiStanding }).standing;
    },
  });
  // Back from linking X: say it worked once, and drop the marker so a reload does not repeat it.
  const toast = useToast();
  useEffect(() => {
    const here = new URL(window.location.href);
    if (xOutcome !== "linked" || here.searchParams.get("x") !== "linked") return;
    here.searchParams.delete("x");
    window.history.replaceState(window.history.state, "", here);
    toast({ title: "X linked", body: "Your X account is verified for the MOI program.", tone: "success" });
  }, [xOutcome, toast]);
  const connect = async () => {
    setConnecting(true);
    await connectWallet();
    setConnecting(false);
  };
  const ownAccount = mounted && isConnected ? connected : undefined;
  const program = useMoiProgram(own ? connected : undefined);
  const genesis = useGenesisRewards(other ? address : ownAccount);
  const genesisMe = genesis.data?.me;
  const rankShare = mounted && own && standing.data ? <RankShare key={rankAccount} standing={standing.data} origin={origin} quiet /> : undefined;
  const earn = [
    { pts: rules.execute, title: "Run a card", body: "Each confirmed transaction you run from a card." },
    { pts: rules.creatorExecute, title: "Your card gets run", body: "Each time someone else runs a card you made." },
    { pts: rules.cardCreate, title: "Publish a card", body: "Once per card, when someone else first runs it." },
    { pts: MOI_PROGRAM.inviterBonus, title: "Invite a wallet", body: "When the wallet you invited completes its first eligible run." },
  ];
  const rulesList = (
    <ul className="row-list">
      {earn.map((rule) => (
        <li key={rule.title} className="flex items-center justify-between gap-3 py-2.5">
          <div className="min-w-0"><p className="text-[14px]">{rule.title}</p><p className="meta mt-0.5">{rule.body}</p></div>
          <span className="num shrink-0 text-[13px] text-amber-text">+{rule.pts} MOI</span>
        </li>
      ))}
    </ul>
  );

  const history = (
    <section id="history" className="panel points-card points-activity scroll-mt-24" aria-labelledby="mine">
      <div className="points-card-head">
        <h2 id="mine" className="h-item">{other ? "Points" : "Recent activity"}</h2>
        <span className="meta">Newest first</span>
      </div>
      {!mounted && !viewAccount ? <RowsSkeleton rows={5} label="Loading your points" />
        : !address || (!viewAccount && !isConnected) ? (
          <div className="flex flex-col items-start gap-4 py-2">
            <p className="text-[14px] text-text-muted">Connect your wallet to see your MOI total and history.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-light btn-sm" aria-busy={connecting} onClick={connect}>
                {connecting && <span className="spinner" aria-hidden="true" />}
                {connecting ? "Connecting…" : "Connect wallet"}
              </button>
              <Link className="btn btn-quiet btn-sm" href="/explore">Browse cards</Link>
            </div>
          </div>
        ) : points.isLoading ? <RowsSkeleton rows={5} label="Loading your points" />
        : points.isError ? (
          <div className="callout callout-danger items-center" role="alert">
            <Icon name="alert" /><span className="flex-1">Your points could not be loaded.</span>
            <RetryButton query={points} />
          </div>
        ) : points.data!.events.length === 0 ? (
          <div className="flex flex-col items-start gap-4 py-2">
            <p className="text-[14px] text-text-muted">{other ? "This wallet has no points yet." : "No points yet. Run a card or publish one to start."}</p>
            <div className="flex gap-2">
              <Link className="btn btn-light btn-sm" href="/explore">Browse cards</Link>
              <Link className="btn btn-quiet btn-sm" href="/compose">Compose a card</Link>
            </div>
          </div>
        ) : (
          <ul ref={arrive} className="row-list" data-testid="my-history">
            {points.data!.events.map((e, i, list) => (
              <li key={eventKey(e, i, list)} className="flex items-center justify-between gap-4 py-2.5 text-[14px]">
                <span className="min-w-0">
                  <span className="block">{POINT_REASON_LABELS[e.reason] ?? e.reason}</span>
                  <span className="meta block">
                    <span>{new Date(e.createdAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                    {e.shortId && <span><Link className="link" href={`/b/${e.shortId}`}>Card</Link></span>}
                    {e.txHash && <span><a className="link num" href={explorerTxUrlFor(e.txHash, e.chainId ?? undefined)} target="_blank" rel="noopener noreferrer">{shortAddress(e.txHash)}</a></span>}
                  </span>
                </span>
                <span className="num shrink-0 text-[13px] text-amber-text">+{e.points}</span>
              </li>
            ))}
          </ul>
        )}
      <div className="points-card-foot points-foot-row">
        <span className="meta num">{points.data && points.data.eventCount > points.data.events.length ? `Latest ${points.data.events.length} of ${points.data.eventCount}` : ""}</span>
        <details className="points-rules">
          <summary className="btn btn-quiet btn-sm">How MOI is earned</summary>
          <div className="points-rules-panel">{rulesList}</div>
        </details>
      </div>
    </section>
  );

  const earningsCard = (
    <section aria-labelledby="earnings-title" className="panel points-card points-earnings scroll-mt-24" id="earnings">
      <div className="points-card-head">
        <h2 id="earnings-title" className="h-item">Creator earnings</h2>
        {address && <Link className="link inline-flex min-h-6 items-center text-[13px]" href={own ? "/dashboard" : `/dashboard?account=${address}`}>Per-card dashboard</Link>}
      </div>
      <Earnings account={mounted || viewAccount ? address : undefined} canWithdraw={own} onConnect={connect} />
    </section>
  );

  return (
    <>
      <HeroStage className="points-stage">
        <div className="points-scene" aria-hidden="true">
          <div className="points-scene-art">
            <Image src="/img/hero.jpg" alt="" fill preload sizes="100vw" quality={75} />
          </div>
          <div className="points-scene-light" />
        </div>
        <header className="container-page points-width points-hero">
          <div className="points-hero-grid">
            <div className="points-hero-main">
              <div>
                <p className="live hero-in mb-4"><span className="seed-dot" aria-hidden="true" /> GIWA Sepolia</p>
                <h1 className="h-display hl-line"><span style={{ "--i": 1 } as React.CSSProperties}>Points</span></h1>
                <p className="lede hero-in mt-4" style={{ "--i": 2 } as React.CSSProperties}>Earn MOI when you run a card, someone runs yours, or a friend you invite completes their first eligible run.</p>
              </div>
              <div className="hero-in" style={{ "--i": 3 } as React.CSSProperties}>
                {!mounted && !viewAccount ? (
                  <div className="points-figs" aria-hidden="true"><div className="skeleton h-16 w-24" /><div className="skeleton h-16 w-20" /><div className="skeleton h-16 w-20" /></div>
                ) : address ? (
                  <dl className="points-figs">
                    <div><dt className="meta">MOI balance</dt><dd className="points-fig num text-amber-text" data-testid="my-total">{points.data ? <CountUp value={points.data.total} from={0} /> : points.isLoading ? <FigSkeleton /> : "—"}</dd><dd className="meta num">{shortAddress(address)}</dd></div>
                    <div><dt className="meta">Global rank</dt><dd className="points-fig num">{standing.data ? <RankFig rank={standing.data.rank} /> : standing.isLoading ? <FigSkeleton /> : "—"}</dd><dd className="meta">All time</dd></div>
                    {genesisMe && <div><dt className="meta">Genesis<span className="points-long"> season</span></dt><dd className="points-fig num"><RankFig rank={genesisMe.rank} /></dd><dd className="meta num">{genesisMe.points.toLocaleString("en-US")}<span className="points-long"> season</span> MOI</dd></div>}
                  </dl>
                ) : (
                  <div className="grid justify-items-start gap-3">
                    <p className="text-[14px] text-text-muted">Connect your wallet to see your MOI, rank and missions.</p>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn btn-light btn-sm" aria-busy={connecting} onClick={connect}>{connecting && <span className="spinner" aria-hidden="true" />}{connecting ? "Connecting…" : "Connect wallet"}</button>
                      <a className="btn btn-quiet btn-sm" href="#leaderboard">See the leaderboard</a>
                    </div>
                  </div>
                )}
                {standing.isError && <RetryButton query={standing} label="Retry rank" className="mt-3" />}
                {invite && !other && <a className="btn btn-light btn-sm mt-4" href="#referrals">Review your invite</a>}
              </div>
            </div>
            <aside className="points-glass hero-in" style={{ "--i": 3 } as React.CSSProperties} aria-label={own ? "Next up" : "How MOI is earned"}>
              {own && mounted ? <NextUp program={program.data} query={program} requiresX={requiresX} /> : (
                <><h2 className="points-glass-title">How MOI is earned</h2>{rulesList}</>
              )}
            </aside>
          </div>
          {viewAccount && (
            <p className="callout mt-6 max-w-2xl" data-testid="viewing-other">
              <Icon name="info" />
              <span>
                {own ? <>This is your connected wallet, <span className="num">{shortAddress(viewAccount)}</span>.</>
                  : <>Viewing <span className="num">{shortAddress(viewAccount)}</span>, read only. <Link className="link" href="/points">Show my wallet</Link></>}
              </span>
            </p>
          )}
          {invalidAccount && (
            <p className="callout callout-warn mt-6 max-w-2xl" role="alert"><Icon name="warn" /><span>That link has no valid wallet address. Showing your own wallet instead.</span></p>
          )}
        </header>
      </HeroStage>

      <div className="container-page page points-width points-page points-board">
        {other ? (
          <>
            <div className="points-grid">
              <GenesisRewards account={address} onConnect={connect} readOnly />
              {earningsCard}
            </div>
            <div className="points-grid">
              <Leaderboard account={ownAccount?.toLowerCase()} />
              {history}
            </div>
          </>
        ) : (
          <>
            <MoiProgram
              key={`${connected ?? "guest"}:${invite ?? ""}`}
              account={ownAccount}
              origin={origin}
              invite={invite}
              onConnect={connect}
              requiresX={requiresX}
              xAvailable={xAvailable}
              xOutcome={xOutcome}
              aside={earningsCard}
              rankShare={rankShare}
            />
            <div className="points-grid">
              <Leaderboard account={ownAccount?.toLowerCase()} />
              {history}
            </div>
            <GenesisRewards account={ownAccount} onConnect={connect} />
          </>
        )}
      </div>
    </>
  );
}

/** Stable across refreshes: a new event on top must not remount (and replay) the rows below it. */
function eventKey(e: PointEvent, i: number, list: PointEvent[]) {
  const base = `${e.txHash}-${e.reason}-${e.shortId}-${e.stage}-${e.createdAt}`;
  const same = list.slice(0, i).filter((o) => o.txHash === e.txHash && o.reason === e.reason && o.shortId === e.shortId && o.stage === e.stage && o.createdAt === e.createdAt).length;
  return `${base}-${same}`;
}

function FigSkeleton() {
  return <span className="skeleton points-fig-skel" role="status" aria-label="Loading" />;
}

/** "#12" counts up; "Unranked" is a word, set smaller so the three figures keep their columns. */
function RankFig({ rank }: { rank: number | null }) {
  return rank === null ? <span className="points-fig-word">{formatMoiRank(rank)}</span> : <>#<CountUp value={rank} from={0} /></>;
}

/** Today, this week, and the next one-time mission, so the hero says what to do next. */
function NextUp({ program, query, requiresX }: { program?: MoiProgramState; query: ReturnType<typeof useMoiProgram>; requiresX: boolean }) {
  const needsX = requiresX && program && !program.xLinked;
  const g = missionGroups(needsX ? undefined : program);
  const daily = g.daily[0]!, weekly = g.weekly[0]!;
  const next = g.once.find((m) => (m.progress ?? 0) < m.target);
  const done = (m: { progress?: number; target: number }) => (m.progress ?? 0) >= m.target;
  return (
    <>
      <h2 className="points-glass-title">Next up <span className="meta num">{needsX ? "Link X first" : "Resets 00:00 UTC"}</span></h2>
      {query.isPending ? <RowsSkeleton rows={3} rowClass="py-2" label="Loading your missions" /> : !program ? (
        <div className="flex items-center justify-between gap-3 py-2" role="alert">
          <p className="text-[14px] text-text-muted">Your missions could not be loaded.</p>
          <RetryButton query={query} />
        </div>
      ) : (
        <ul ref={arrive} className="row-list">
          {needsX && (
            <li className="points-next">
              <span className="mission-mark text-amber-text"><Icon name="info" /></span>
              <span className="min-w-0"><span className="block text-[14px]">Link X to start earning</span><span className="meta block">Missions and invites count after X is linked</span></span>
              <a className="btn btn-light btn-sm" href="#moi-account">Link X</a>
            </li>
          )}
          <li className="points-next" data-done={!needsX && done(daily) || undefined}>
            <span className={`mission-mark ${!needsX && done(daily) ? "text-success" : "text-amber-text"}`}><Icon name={!needsX && done(daily) ? "check" : "cards"} /></span>
            <span className="min-w-0"><span className="block text-[14px]">{daily.title}</span><span className="meta block">{needsX ? "Not counting yet" : done(daily) ? `${daily.progress} ${daily.progress === 1 ? "run" : "runs"} today` : "One credited run"}</span></span>
            {!needsX && done(daily) ? <span className="flex items-center gap-1 text-[13px] text-success"><Icon name="check" size={14} />Done</span> : null}
          </li>
          <li className="points-next">
            <span className={`mission-mark ${!needsX && done(weekly) ? "text-success" : "text-amber-text"}`}><Icon name={!needsX && done(weekly) ? "check" : "grid"} /></span>
            <span className="min-w-0"><span className="block text-[14px]">{weekly.title}</span><progress ref={fillMeter} aria-label={weekly.title} className="moi-meter mt-2 max-w-40" value={Math.min(weekly.progress ?? 0, weekly.target)} max={weekly.target} /></span>
            {!needsX && <span className="num text-[13px] text-text-muted">{`${Math.min(weekly.progress ?? 0, weekly.target)}/${weekly.target}`}</span>}
          </li>
          {!needsX && (next ? (
            <li className="points-next">
              <span className="mission-mark text-amber-text"><Icon name={next.icon} /></span>
              <span className="min-w-0"><span className="block text-[14px]">{next.title}</span><span className="meta block">One-time mission</span></span>
              <Link className="btn btn-quiet btn-sm" href={next.href}>{next.action}</Link>
            </li>
          ) : (
            <li className="points-next">
              <span className="mission-mark text-success"><Icon name="check" /></span>
              <span className="min-w-0"><span className="block text-[14px]">All one-time missions done</span><span className="meta block">Daily and weekly missions keep counting</span></span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
