"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { POINT_REASON_LABELS, explorerTxUrlFor, shortAddress } from "../_lib/site";
import { usePoints, useWalletUI } from "../_components/wallet";
import { useMounted } from "../_lib/hooks";
import { Address, CountUp, RowsSkeleton } from "../_components/ui/bits";
import { Icon } from "../_components/ui/Icon";
import { Earnings } from "./Earnings";
import { MoiProgram } from "./MoiProgram";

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
      const res = await fetch("/api/points/leaderboard?limit=20");
      if (!res.ok) throw new Error("Could not load the leaderboard");
      return (await res.json()) as { leaderboard: { rank: number; account: string; points: number }[] };
    },
  });
  const mounted = mountedEarly;
  const me = connected?.toLowerCase();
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
    <div className="container-page page">
      <header>
        <h1 className="h-page">Points</h1>
        <p className="lede mt-3">MOI points for using JEBI on GIWA: run cards, publish cards, and get your cards run.</p>
        <p className="mt-3 text-[15px] text-text-muted">Made cards? <a className="link" href="#earnings">See the commission they earned</a> and withdraw it.</p>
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

      <section aria-labelledby="rules" className="mt-10">
        <h2 id="rules" className="sr-only">How you earn</h2>
        <ul className="grid gap-3 sm:grid-cols-3">
          {earn.map((r) => (
            <li key={r.title} className="panel panel-pad">
              <p className="num text-[15px] text-amber-text">+{r.pts} MOI</p>
              <p className="h-item mt-4">{r.title}</p>
              <p className="mt-1 text-[14px] leading-5 text-text-muted">{r.body}</p>
            </li>
          ))}
        </ul>
        <p className="meta mt-4"><span>Runs are verified on-chain before points are credited, once per transaction.</span></p>
      </section>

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

      <div className="mt-12 grid gap-12 lg:grid-cols-2 lg:gap-16">
        <section aria-labelledby="mine">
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

        <section aria-labelledby="board">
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

      <section aria-labelledby="earnings-title" className="mt-16" id="earnings">
        <h2 id="earnings-title" className="h-section">{other ? "Creator earnings" : "Your creator earnings"}</h2>
        <p className="mt-3 max-w-2xl text-[15px] text-text-muted">
          Cards that send ETH or spend tokens through JebiRouter include a 1% commission in the amount; 70% of it is credited to
          the card&apos;s creator and can be withdrawn at any time. Testnet amounts.
        </p>
        <Earnings account={mounted || viewAccount ? address : undefined} canWithdraw={own} onConnect={connect} />
      </section>
    </div>
  );
}
