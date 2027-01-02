"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CountUp } from "../_components/ui/bits";
import { Icon } from "../_components/ui/Icon";
import { MoiBadgeTag, MoiBadges } from "./MoiBadges";
import { formatMoiRank } from "./rank-card";
import { RetryButton } from "./RetryButton";
import { genesisArtPath, GENESIS_ART_SIZE, GENESIS_ART_TEXT } from "./genesis-art";
import {
  COMMUNITY_PICK_USERS, GENESIS_DRAW_LIMIT, GENESIS_MIN_CARD_USERS, GENESIS_MIN_RUN_DAYS, GENESIS_REWARD_LIMIT,
  type AwardKind, type GenesisRewards as Rewards,
} from "./reward-types";

const number = new Intl.NumberFormat("en-US");
const EDITIONS: AwardKind[] = ["ranked", "draw"];

/** The Genesis season and this wallet's place in it. Shared by the hero and the Genesis card. */
export function useGenesisRewards(account?: string) {
  return useQuery({
    queryKey: ["points", "genesis", account?.toLowerCase()],
    queryFn: async ({ signal }) => {
      const res = await fetch(account ? `/api/points/rewards?limit=1&account=${account}` : "/api/points/rewards?limit=1", { signal });
      if (!res.ok) throw new Error("Genesis season is unavailable");
      return await res.json() as Rewards;
    },
    refetchInterval: (result) => result.state.data?.season.phase === "drawing" ? 4_000 : 60_000,
    refetchOnWindowFocus: true,
  });
}

export function GenesisRewards({ account, onConnect, readOnly }: { account?: string; onConnect: () => void; readOnly?: boolean }) {
  const query = useGenesisRewards(account);
  const phase = query.data?.season.phase;
  return (
    <section id="genesis" className="panel points-card genesis-card scroll-mt-24" aria-labelledby="genesis-title">
      <header className="genesis-header">
        <h2 id="genesis-title" className="h-item">Genesis season</h2>
        {phase && (
          <span className="genesis-status" data-phase={phase}><span className="seed-dot" aria-hidden="true" />
            {phase === "open" ? "Open until JEBI closes it" : phase === "drawing" ? "Drawing rewards" : "Final results"}
          </span>
        )}
      </header>
      {query.isLoading && <GenesisSkeleton />}
      {query.isError && (
        <div role="alert" className="callout callout-danger mt-5 items-center">
          <Icon name="alert" /><span className="flex-1">Genesis rewards could not be loaded.</span>
          <RetryButton query={query} />
        </div>
      )}
      {query.data && <GenesisSeason data={query.data} onConnect={onConnect} readOnly={readOnly} />}
    </section>
  );
}

/** The season card's three columns: artwork, this wallet's figures, the two paths. */
function GenesisSkeleton() {
  return (
    <div className="genesis-grid" role="status" aria-label="Loading Genesis rewards">
      <div className="skeleton w-full" style={{ aspectRatio: `${GENESIS_ART_SIZE.width} / ${GENESIS_ART_SIZE.height}`, borderRadius: 16 }} />
      <div className="grid content-start gap-2.5 pt-1">
        <div className="skeleton h-3.5 w-full" /><div className="skeleton h-3.5 w-11/12" /><div className="skeleton h-3.5 w-1/2" />
        <div className="mt-3 grid grid-cols-3 gap-4">{[0, 1, 2].map((i) => <div key={i} className="grid gap-2"><div className="skeleton h-3 w-16" /><div className="skeleton h-7 w-4/5" /></div>)}</div>
      </div>
      <div className="genesis-paths">{[0, 1].map((i) => <div key={i} className="flex gap-[9px]"><div className="skeleton h-6 w-6" /><div className="grid h-[42px] flex-1 content-center gap-2"><div className="skeleton h-3.5 w-2/5" /><div className="skeleton h-3 w-4/5" /></div></div>)}</div>
    </div>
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
      </figcaption>
    </figure>
  );
}

function GenesisSeason({ data, onConnect, readOnly }: { data: Rewards; onConnect: () => void; readOnly?: boolean }) {
  const { season, me, draw } = data;
  const place = me?.rank ?? null;
  const topRank = place !== null && place <= GENESIS_REWARD_LIMIT;
  const drawStatus = season.phase === "drawing" && draw ? `Waiting for verified randomness from Quicknet round ${number.format(draw.round)}.` : null;

  return (
    <>
      <div className="genesis-grid">
        <GenesisArt award={me?.award?.kind} />
        <div className="genesis-wallet">
          <p className="genesis-intro">
            Up to {number.format(GENESIS_REWARD_LIMIT)} SBTs by rank and {GENESIS_DRAW_LIMIT} by draw for the remaining eligible wallets.
            JEBI awards one per wallet when the season ends.
          </p>
          {me ? (
            <>
              <dl className="genesis-metrics">
                <div><dt className="meta">Season MOI</dt><dd className="num text-amber-text"><CountUp value={me.points} from={0} /></dd></div>
                <div><dt className="meta">Eligible rank</dt><dd className={place === null ? "genesis-x" : "num"}>{place === null ? formatMoiRank(place) : <>#<CountUp value={place} from={0} /></>}</dd></div>
                <div>
                  <dt className="meta">Identity</dt>
                  <dd className="genesis-x">{me.linkedX ? <span className="text-success">X linked</span>
                    : season.phase === "open" && !readOnly ? <a className="link text-amber-text" href="#moi-account">Link X</a> : season.phase === "open" ? <span className="text-text-muted">X not linked</span> : <span className="text-text-muted">X unlinked at cutoff</span>}</dd>
                </div>
              </dl>
              <MoiBadges badges={me.badges.filter((badge) => badge !== "rankedSbt" && badge !== "drawSbt")} className="mt-3" />
              {me.award && (
                <div className="genesis-earned" role="status">
                  <MoiBadgeTag badge={me.award.kind === "ranked" ? "rankedSbt" : "drawSbt"} />
                  <span className="meta">{me.award.kind === "ranked" ? `Rank ${formatMoiRank(me.award.position)}` : "Awarded in the community draw"}</span>
                </div>
              )}
            </>
          ) : readOnly ? (
            <p className="meta">This wallet has no Genesis season progress yet.</p>
          ) : (
            <div className="genesis-connect">
              <p className="meta">{season.phase === "open" ? "Connect your wallet to see your progress." : "Connect to check your result on JEBI."}</p>
              <button className="btn btn-light btn-sm" type="button" onClick={onConnect}>Connect wallet</button>
            </div>
          )}
        </div>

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

      <div className="genesis-foot">
        <p className="meta">
          A card earns Community Pick after {COMMUNITY_PICK_USERS} distinct runners with X linked run it. <Link className="link" href="/explore">See this week’s card spotlight</Link>
        </p>
        {draw && <a className="btn btn-quiet btn-sm" href="/api/points/rewards/draw" target="_blank" rel="noopener noreferrer">Verify draw</a>}
      </div>
      {drawStatus && <p className="meta mt-3" role="status">{drawStatus}</p>}
    </>
  );
}
