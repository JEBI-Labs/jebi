"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Address, RowsSkeleton } from "../_components/ui/bits";
import { Icon } from "../_components/ui/Icon";
import { GenesisClaim } from "./GenesisClaim";
import { MoiBadges } from "./MoiBadges";
import { formatMoiRank } from "./rank-card";
import {
  COMMUNITY_PICK_USERS, GENESIS_MIN_CARD_USERS, GENESIS_MIN_RUN_DAYS, GENESIS_REWARD_LIMIT, type GenesisRewards as Rewards,
} from "./reward-types";

const number = new Intl.NumberFormat("en-US");
const date = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", dateStyle: "medium", timeStyle: "short",
});

export function GenesisRewards({ account, onConnect }: { account?: string; onConnect: () => void }) {
  const query = useQuery({
    queryKey: ["points", "genesis", account?.toLowerCase()],
    queryFn: async ({ signal }) => {
      const res = await fetch(account ? `/api/points/rewards?account=${account}` : "/api/points/rewards", { signal });
      if (!res.ok) throw new Error("Genesis season is unavailable");
      return await res.json() as Rewards;
    },
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  return (
    <section id="genesis" className="genesis-section scroll-mt-24" aria-labelledby="genesis-title">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="genesis-title" className="h-section">Genesis season</h2>
        {query.data && (
          <span className="live"><span className="seed-dot" aria-hidden="true" />
            {query.data.season.phase === "open" ? "Open" : query.data.season.phase === "review" ? "In review" : "Final results"}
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

function GenesisSeason({ data, account, onConnect }: { data: Rewards; account?: string; onConnect: () => void }) {
  const { season, leaderboard, me } = data;
  const place = me?.rank ?? null;
  const awarded = place !== null && place <= GENESIS_REWARD_LIMIT;
  const window = season.claimDeadline ? `Claim by ${date.format(new Date(season.claimDeadline))} UTC.` : null;

  return (
    <>
      <p className="mb-5 mt-3 max-w-2xl text-[15px] text-text-muted">
        Earn a non-transferable Genesis SBT by placing in the top {number.format(GENESIS_REWARD_LIMIT)} eligible wallets.
        {season.phase === "open" && " The season stays open until JEBI closes it."}
        {season.phase === "review" && season.reviewUntil && ` Scoring has ended. Review runs through ${date.format(new Date(season.reviewUntil))} UTC.`}
        {season.phase === "final" && window && ` ${window}`}
      </p>
      <div className="points-columns genesis-grid">
        <div className="panel panel-pad">
          <h3 className="h-item">Your season</h3>
          {!me ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="meta">Connect a wallet to check your eligibility.</p>
              <button className="btn btn-light btn-sm" type="button" onClick={onConnect}>Connect wallet</button>
            </div>
          ) : (
            <>
              <dl className="genesis-metrics mt-4">
                <div><dt className="meta">Season MOI</dt><dd className="num text-amber-text">{number.format(me.points)}</dd></div>
                <div><dt className="meta">Eligible rank</dt><dd className="num">{formatMoiRank(place)}</dd></div>
              </dl>
              <ul className="genesis-checks mt-5" aria-label="SBT eligibility">
                <li><Icon name="check" /><span>Wallet connected</span></li>
                <li><Icon name={me.linkedX ? "check" : "seed"} /><span>{me.linkedX ? "X account linked" : season.phase === "open" ? <a className="link" href="#moi-account">Link X in MOI access</a> : "X was not linked at cutoff"}</span></li>
                <li>
                  <Icon name={me.runDays >= GENESIS_MIN_RUN_DAYS || me.cardUsers >= GENESIS_MIN_CARD_USERS ? "check" : "seed"} />
                  <span>
                    Eligibility activity
                    <span className="meta mt-0.5 block">{Math.min(me.runDays, GENESIS_MIN_RUN_DAYS)}/{GENESIS_MIN_RUN_DAYS} run days or {Math.min(me.cardUsers, GENESIS_MIN_CARD_USERS)}/{GENESIS_MIN_CARD_USERS} distinct wallets running your cards</span>
                  </span>
                </li>
              </ul>
              <MoiBadges badges={me.badges} className="mt-4" />
              {season.phase === "final" && awarded && (
                <div className="mt-5 border-t border-line pt-4">
                  {account && me.claim && season.claimDeadline && place !== null
                    ? <GenesisClaim key={account} claim={me.claim} rank={place} deadline={season.claimDeadline} />
                    : <p className="meta">You qualified for the Genesis SBT. Claims open after JEBI publishes the award contract.</p>}
                </div>
              )}
            </>
          )}
        </div>
        <div>
          <h3 className="h-item">Season leaderboard</h3>
          <p className="meta mt-2">Card execution and creator MOI earned after the season opened.</p>
          {!leaderboard.length ? <p className="meta mt-4 border-t border-line pt-4">{season.phase === "final" ? "No wallets qualified." : "No wallets have qualified yet."}</p> : (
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
      </div>
      <p className="meta mt-5">
        A card earns Community Pick after {COMMUNITY_PICK_USERS} distinct wallets run it. <Link className="link" href="/explore">See this week’s card spotlight</Link>
      </p>
    </>
  );
}
