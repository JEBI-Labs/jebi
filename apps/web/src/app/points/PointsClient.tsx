"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { POINT_REASON_LABELS, explorerTxUrlFor, shortAddress } from "../_lib/site";
import { usePoints, useWalletUI } from "../_components/wallet";
import { useMounted } from "../_lib/hooks";
import { Address, CountUp, RowsSkeleton } from "../_components/ui/bits";
import { Icon } from "../_components/ui/Icon";
import { HeroStage } from "../_components/landing/HeroStage";
import { Earnings } from "./Earnings";
import { MoiProgram } from "./MoiProgram";
import { GenesisRewards } from "./GenesisRewards";
import { MoiBadges } from "./MoiBadges";
import type { MoiBadge } from "./reward-types";
import { RankShare } from "./RankShare";
import { formatMoiRank, type MoiStanding } from "./rank-card";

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
  const board = useQuery({
    queryKey: ["points", "leaderboard"],
    queryFn: async () => {
      const res = await fetch("/api/points/leaderboard?limit=20&badges=1");
      if (!res.ok) throw new Error("Could not load the leaderboard");
      return (await res.json()) as { leaderboard: { rank: number; account: string; points: number }[]; badges?: Record<string, MoiBadge[]> };
    },
  });
  const mounted = mountedEarly;
  const me = connected?.toLowerCase();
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
  const rank = standing.data ? formatMoiRank(standing.data.rank) : "—";
  const connect = async () => {
    setConnecting(true);
    await connectWallet();
    setConnecting(false);
  };
  const earn = [
    { pts: rules.execute, title: "Run a card", body: "Each confirmed transaction you run from a card." },
    { pts: rules.creatorExecute, title: "Your card gets run", body: "Each time someone else runs a card you made." },
    { pts: rules.cardCreate, title: "Publish a card", body: "Once per card, when someone else first runs it." },
  ];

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
          <div className="points-columns items-end">
            <div>
              <p className="live hero-in mb-4"><span className="seed-dot" aria-hidden="true" /> GIWA Sepolia</p>
              <h1 className="h-display hl-line"><span style={{ "--i": 1 } as React.CSSProperties}>Points</span></h1>
              <p className="lede hero-in mt-4" style={{ "--i": 2 } as React.CSSProperties}>Earn MOI when you run a card, someone runs yours, or a friend you invite completes their first eligible run.</p>
              {invite && !other && <a className="btn btn-light btn-sm mt-4" href="#referrals">Review your invite <Icon name="arrow-right" /></a>}
            </div>
            <div className="points-totals hero-in" style={{ "--i": 3 } as React.CSSProperties}>
              <dl className="grid grid-cols-2 gap-5">
                <div><dt className="meta">MOI balance</dt><dd className="num mt-1 text-2xl text-amber-text">{points.data?.total.toLocaleString("en-US") ?? "—"}</dd></div>
                <div><dt className="meta">{other ? "Global rank" : "Your global rank"}</dt><dd className="num mt-1 text-xl sm:text-2xl">{rank}</dd></div>
              </dl>
              <div className="points-rank-action">
                {mounted && own && standing.data && <RankShare key={rankAccount} standing={standing.data} origin={origin} />}
                {standing.isError && <button type="button" className="btn btn-quiet btn-sm" onClick={() => standing.refetch()}>Retry rank</button>}
              </div>
            </div>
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

      <div className="container-page page points-width points-page">
        <nav className="points-nav flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-line py-3" aria-label="Points sections">
          {!other && <><a className="btn btn-ghost btn-sm" href="#missions">Missions</a><a className="btn btn-ghost btn-sm" href="#referrals">Referrals</a></>}
          {!other && <a className="btn btn-ghost btn-sm" href="#genesis">Genesis rewards</a>}
          <a className="btn btn-ghost btn-sm" href="#leaderboard">Leaderboard</a>
          <a className="btn btn-ghost btn-sm" href="#history">History</a>
          <a className="btn btn-ghost btn-sm" href="#earnings">Creator earnings</a>
        </nav>

        {!other && <MoiProgram
          key={`${connected ?? "guest"}:${invite ?? ""}`}
          account={mounted && isConnected ? connected : undefined}
          origin={origin}
          invite={invite}
          onConnect={connect}
          requiresX={requiresX}
          xAvailable={xAvailable}
          xOutcome={xOutcome}
        />}

        {!other && <GenesisRewards account={mounted && isConnected ? connected : undefined} onConnect={connect} />}

        <div className="points-columns points-history">
          <section id="history" className="scroll-mt-24" aria-labelledby="mine">
            <h2 id="mine" className="h-section">{other ? "Points" : "Your points"}</h2>
            {!mounted && !viewAccount ? (
              <div className="mt-6"><div className="skeleton h-14 w-40" /><div className="mt-6"><RowsSkeleton rows={3} label="Loading your points" /></div></div>
            ) : !address || (!viewAccount && !isConnected) ? (
              <div className="panel panel-pad mt-6 flex flex-col items-start gap-4">
                <p className="text-[15px] text-text-muted">Connect your wallet to see your MOI total and history.</p>
                <button
                  type="button"
                  className="btn btn-light"
                  aria-busy={connecting}
                  onClick={connect}
                >
                  {connecting && <span className="spinner" aria-hidden="true" />}
                  {connecting ? "Connecting…" : "Connect wallet"}
                </button>
              </div>
            ) : points.isLoading ? (
              <div className="mt-6"><div className="skeleton h-14 w-40" /><div className="mt-6"><RowsSkeleton rows={4} label="Loading your points" /></div></div>
            ) : points.isError ? (
              <div className="callout callout-danger mt-6 items-center" role="alert">
                <Icon name="alert" /><span className="flex-1">Your points could not be loaded.</span>
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => points.refetch()}>Retry</button>
              </div>
            ) : (
              <>
                <p className="figure mt-6" data-testid="my-total"><CountUp value={points.data!.total} /></p>
                <p className="meta mt-3"><span>MOI for <span className="num">{shortAddress(address)}</span></span></p>
                {points.data!.events.length === 0 ? (
                  <div className="panel panel-pad mt-6 flex flex-col items-start gap-4">
                    <p className="text-[15px] text-text-muted">{other ? "This wallet has no points yet." : "No points yet. Run a card or publish one to start."}</p>
                    <div className="flex gap-2">
                      <Link className="btn btn-light btn-sm" href="/explore">Browse cards</Link>
                      <Link className="btn btn-quiet btn-sm" href="/compose">Compose a card</Link>
                    </div>
                  </div>
                ) : (
                  <ul className="row-list mt-6">
                    {points.data!.events.map((e, i) => (
                      <li key={`${e.txHash}-${e.reason}-${i}`} className="flex items-center justify-between gap-4 py-3 text-[15px]">
                        <span className="min-w-0">
                          <span className="block">{POINT_REASON_LABELS[e.reason] ?? e.reason}</span>
                          <span className="meta block">
                            <span>{new Date(e.createdAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                            {e.shortId && <span><Link className="link" href={`/b/${e.shortId}`}>Card</Link></span>}
                            {e.txHash && <span><a className="link num" href={explorerTxUrlFor(e.txHash, e.chainId ?? undefined)} target="_blank" rel="noopener noreferrer">{shortAddress(e.txHash)}</a></span>}
                          </span>
                        </span>
                        <span className="num text-[14px] text-amber-text">+{e.points}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>

          <section id="leaderboard" className="scroll-mt-24" aria-labelledby="board">
            <h2 id="board" className="h-section">Leaderboard</h2>
            {board.isLoading ? (
              <div className="mt-6"><RowsSkeleton rows={6} label="Loading the leaderboard" /></div>
            ) : board.isError ? (
              <div className="callout callout-danger mt-6 items-center" role="alert">
                <Icon name="alert" /><span className="flex-1">The leaderboard could not be loaded.</span>
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => board.refetch()}>Retry</button>
              </div>
            ) : board.data!.leaderboard.length === 0 ? (
              <div className="panel panel-pad mt-6 flex flex-col items-start gap-4">
                <p className="text-[15px] text-text-muted">Nobody has points yet. The first run takes the top row.</p>
                <Link className="btn btn-light btn-sm" href="/explore">Browse cards</Link>
              </div>
            ) : (
              <table className="mt-6 w-full text-[15px]">
                <thead>
                  <tr className="label text-left" style={{ boxShadow: "inset 0 -1px 0 var(--line-strong)" }}>
                    <th scope="col" className="w-16 pb-3 font-normal">Rank</th>
                    <th scope="col" className="pb-3 font-normal">Wallet</th>
                    <th scope="col" className="pb-3 text-right font-normal">MOI</th>
                  </tr>
                </thead>
                <tbody className="row-list">
                  {board.data!.leaderboard.map((r) => {
                    const mine = mounted && r.account === me;
                    return (
                      <tr key={r.account} aria-current={mine ? "true" : undefined}>
                        <td className="num py-3 text-[14px] text-text-subtle">{String(r.rank).padStart(2, "0")}</td>
                        <td className="py-3">
                          <span className="inline-flex items-center gap-3">
                            <Address value={r.account} />
                            {mine && <span className="inline-flex items-center gap-2 text-[13px] text-text-muted"><span className="seed-dot" aria-hidden="true" />You</span>}
                          </span>
                          <MoiBadges badges={board.data?.badges?.[r.account]} className="mt-1" />
                        </td>
                        <td className="num py-3 text-right">{r.points.toLocaleString("en-US")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        </div>

        <details className="mt-8 border-t border-line pt-5">
          <summary className="h-item cursor-pointer">How MOI is earned</summary>
          <ul className="row-list mt-2">
            {earn.map((rule) => (
              <li key={rule.title} className="flex items-center justify-between gap-3 py-3 last:pb-0">
                <div><p className="text-[15px]">{rule.title}</p><p className="meta mt-1">{rule.body}</p></div>
                <span className="num shrink-0 text-[14px] text-amber-text">+{rule.pts} MOI</span>
              </li>
            ))}
          </ul>
        </details>

        <section aria-labelledby="earnings-title" className="mt-12 scroll-mt-24" id="earnings">
          <h2 id="earnings-title" className="h-section">{other ? "Creator earnings" : "Your creator earnings"}</h2>
          <p className="mt-3 max-w-2xl text-[15px] text-text-muted">
            Cards that send ETH or spend tokens through JebiRouter include a 1% commission in the amount; 70% of it is credited to
            the card&apos;s creator and can be withdrawn at any time. Testnet amounts.
          </p>
          <Earnings account={mounted || viewAccount ? address : undefined} canWithdraw={own} onConnect={connect} />
        </section>
      </div>
    </>
  );
}
