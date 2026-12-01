"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Address, RowsSkeleton } from "../_components/ui/bits";
import { Icon } from "../_components/ui/Icon";
import { MoiBadgeTag, MoiBadges } from "./MoiBadges";
import { formatMoiRank } from "./rank-card";
import { genesisArtPath, GENESIS_ART_SIZE, GENESIS_ART_TEXT } from "./genesis-art";
import {
  COMMUNITY_PICK_USERS, GENESIS_DRAW_LIMIT, GENESIS_MIN_CARD_USERS, GENESIS_MIN_RUN_DAYS, GENESIS_REWARD_LIMIT,
  type AwardKind, type GenesisRewards as Rewards,
} from "./reward-types";

const number = new Intl.NumberFormat("en-US");
const EDITIONS: AwardKind[] = ["ranked", "draw"];

export function GenesisRewards({ account, onConnect }: { account?: string; onConnect: () => void }) {
  const query = useQuery({
    queryKey: ["points", "genesis", account?.toLowerCase()],
    queryFn: async ({ signal }) => {
      const res = await fetch(account ? `/api/points/rewards?account=${account}` : "/api/points/rewards", { signal });
      if (!res.ok) throw new Error("Genesis season is unavailable");
      return await res.json() as Rewards;
    },
    refetchInterval: (result) => result.state.data?.season.phase === "drawing" ? 4_000 : 60_000,
    refetchOnWindowFocus: true,
  });

  const phase = query.data?.season.phase;
  return (
    <section id="genesis" className="genesis-section scroll-mt-24" aria-labelledby="genesis-title">
      <header className="genesis-header">
        <h2 id="genesis-title" className="h-section">Genesis season</h2>
        {phase && (
          <span className="genesis-status" data-phase={phase}><span className="seed-dot" aria-hidden="true" />
            {phase === "open" ? "Open until JEBI closes it" : phase === "drawing" ? "Drawing rewards" : "Final results"}
          </span>
        )}
      </header>
      {query.isLoading && <div className="mt-5"><RowsSkeleton rows={3} label="Loading Genesis rewards" /></div>}
      {query.isError && (
        <div role="alert" className="callout callout-danger mt-5">
          <span className="flex-1">Genesis rewards could not be loaded.</span>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => query.refetch()}>Retry</button>
        </div>
      )}
      {query.data && <GenesisSeason data={query.data} account={account} onConnect={onConnect} />}
    </section>
  );
}

function GenesisArt({ award }: { award: AwardKind | undefined }) {
  const [selected, select] = useState<AwardKind>();
  const kind = selected ?? award ?? "ranked";

  return (
    <figure className="genesis-art">
      <div className="genesis-art-frame">
        <Image
          {...GENESIS_ART_SIZE}
          src={genesisArtPath(kind)}
          unoptimized
          alt={`JEBI Genesis SBT · ${GENESIS_ART_TEXT[kind]}`}
        />
      </div>
      <figcaption className="genesis-art-controls">
        <div role="group" aria-label="Genesis artwork">
          {EDITIONS.map((edition) => (
            <button key={edition} type="button" aria-pressed={kind === edition} onClick={() => select(edition)}>
              {GENESIS_ART_TEXT[edition]}
            </button>
          ))}
        </div>
        <span className="meta">{kind === "ranked" ? `Up to ${number.format(GENESIS_REWARD_LIMIT)} awards` : `Up to ${GENESIS_DRAW_LIMIT} awards`}</span>
      </figcaption>
    </figure>
  );
}

function GenesisSeason({ data, account, onConnect }: { data: Rewards; account?: string; onConnect: () => void }) {
  const { season, leaderboard, me, draw } = data;
  const place = me?.rank ?? null;
  const topRank = place !== null && place <= GENESIS_REWARD_LIMIT;
  const appeal = season.phase === "drawing" && draw ? `Waiting for verified randomness from Quicknet round ${number.format(draw.round)}.` : null;

  return (
    <>
      <p className="genesis-intro">
        JEBI awards up to {number.format(GENESIS_REWARD_LIMIT)} Genesis SBTs by season rank and up to {GENESIS_DRAW_LIMIT} through a draw for the remaining eligible wallets.
        Each wallet can earn one. Awards appear on JEBI when the season ends.
      </p>
      <div className="genesis-grid">
        <GenesisArt award={me?.award?.kind} />
        <div className="genesis-wallet panel panel-pad">
          <h3 className="h-item">Your season</h3>
          {me ? (
            <>
              <dl className="genesis-metrics">
                <div><dt className="meta">Season MOI</dt><dd className="num text-amber-text">{number.format(me.points)}</dd></div>
                <div><dt className="meta">Eligible rank</dt><dd className="num">{formatMoiRank(place)}</dd></div>
              </dl>
              <div className="genesis-identity meta">
                <span><Icon name="check" /> Wallet connected</span>
                <span>
                  <Icon name={me.linkedX ? "check" : "seed"} />
                  {me.linkedX ? "X linked" : season.phase === "open" ? <a className="link" href="#moi-account">Link X</a> : "X unlinked at cutoff"}
                </span>
              </div>
              <MoiBadges badges={me.badges.filter((badge) => badge !== "rankedSbt" && badge !== "drawSbt")} className="mt-4" />
              {me.award && (
                <div className="genesis-earned" role="status">
                  <MoiBadgeTag badge={me.award.kind === "ranked" ? "rankedSbt" : "drawSbt"} />
                  <span className="meta">{me.award.kind === "ranked" ? `Rank ${formatMoiRank(me.award.position)}` : "Awarded in the community draw"}</span>
                </div>
              )}
            </>
          ) : season.phase === "open" ? (
            <div className="genesis-connect">
              <p className="meta">Connect your wallet to see your progress.</p>
              <button className="btn btn-light btn-sm" type="button" onClick={onConnect}>Connect wallet</button>
            </div>
          ) : <p className="meta mt-3">Connect to check your result on JEBI.</p>}
          {!me && season.phase !== "open" && <button className="btn btn-light btn-sm mt-3" type="button" onClick={onConnect}>Connect wallet</button>}

          <ul className="genesis-paths" aria-label="Ways to earn a Genesis SBT">
            <li>
              <span className="genesis-path-mark" aria-hidden="true"><Icon name="arrow-up" /></span>
              <span><strong>Ranked edition</strong>
                <span className="meta">{me
                  ? `${Math.min(me.runDays, GENESIS_MIN_RUN_DAYS)}/${GENESIS_MIN_RUN_DAYS} run days or ${Math.min(me.cardUsers, GENESIS_MIN_CARD_USERS)}/${GENESIS_MIN_CARD_USERS} distinct runners on your cards`
                  : "Link X and run cards on two days, or get two distinct runners on your cards."}</span>
              </span>
            </li>
            <li>
              <span className="genesis-path-mark" aria-hidden="true"><Icon name="plus" /></span>
              <span><strong>Community edition</strong>
                <span className="meta">{topRank ? "Your current rank is within the ranked allocation."
                  : me?.drawEligible ? season.phase === "open" ? "Currently eligible for the draw."
                    : "Your wallet was entered at cutoff."
                  : "Link X and make one credited card run or earn a creator credit."}</span>
              </span>
            </li>
          </ul>
        </div>
      </div>

      <div className="genesis-ranking">
        <div className="genesis-ranking-head">
          <div><h3 className="h-item">Season leaderboard</h3>
            <p className="meta mt-1">Card execution and creator MOI earned during Genesis.</p></div>
          {draw && <a className="btn btn-quiet btn-sm" href="/api/points/rewards/draw" target="_blank" rel="noopener noreferrer">Verify draw <Icon name="open" /></a>}
        </div>
        {appeal && <p className="meta mt-4" role="status">{appeal}</p>}
        {!leaderboard.length ? <p className="meta mt-4 border-t border-line pt-4">{season.phase === "final" ? "No wallets qualified for the ranked edition." : "No wallets have qualified for the ranked edition yet."}</p> : (
          <table className="mt-4 w-full text-[14px]">
            <thead><tr className="label border-b border-line text-left"><th scope="col" className="pb-2">Rank</th><th scope="col" className="pb-2">Wallet</th><th scope="col" className="pb-2 text-right">MOI</th></tr></thead>
            <tbody className="row-list">
              {leaderboard.map((entry) => (
                <tr key={entry.account} aria-current={entry.account === account?.toLowerCase() ? "true" : undefined}>
                  <td className="num py-2.5">{formatMoiRank(entry.rank)}</td>
                  <td className="py-2.5"><Address value={entry.account} /></td>
                  <td className="num py-2.5 text-right">{number.format(entry.points)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="meta mt-5">
        A card earns Community Pick after {COMMUNITY_PICK_USERS} distinct wallets run it. <Link className="link" href="/explore">See this week’s card spotlight</Link>
      </p>
    </>
  );
}
