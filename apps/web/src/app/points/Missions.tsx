"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MOI_PROGRAM } from "@jebi/core";
import type { MoiProgramState } from "@/lib/moi-program";
import { Icon, type IconName } from "../_components/ui/Icon";
import { useToast } from "../_components/ui/Toast";
import { deliverSeed } from "../_components/flight";
import { RetryButton } from "./RetryButton";
import { arrive, fillMeter } from "./arrive";

const periods = [
  { key: "daily", title: "Daily", reset: "Resets at 00:00 UTC" },
  { key: "weekly", title: "Weekly", reset: "Resets Monday at 00:00 UTC" },
  { key: "once", title: "One-time", reset: null },
] as const;

type Mission = {
  id: string;
  title: string;
  detail: string;
  icon: IconName;
  target: number;
  progress?: number;
  href: string;
  action: string;
};

export function missionGroups(program?: MoiProgramState): Record<(typeof periods)[number]["key"], Mission[]> {
  return {
    daily: [{
      id: "daily", title: "Run a card today", detail: "Complete a card run that earns MOI on GIWA Sepolia.", icon: "cards",
      target: MOI_PROGRAM.dailyRuns, progress: program?.daily.runs, href: "/explore", action: "Browse cards",
    }],
    weekly: [{
      id: "weekly", title: `Run ${MOI_PROGRAM.weeklyRuns} cards this week`, detail: "Count one run per credited transaction, including batches.", icon: "grid",
      target: MOI_PROGRAM.weeklyRuns, progress: program?.weekly.runs, href: "/explore", action: "Browse cards",
    }],
    once: [
      { id: "first-run", title: "Complete your first run", detail: "Earn your first execution credit on GIWA Sepolia.", icon: "seed", target: 1,
        progress: program?.milestones && Number(program.milestones.firstRun), href: "/explore", action: "Explore" },
      { id: "first-creator", title: "Get your first creator credit", detail: "Have another wallet run one of your published cards.", icon: "cards", target: 1,
        progress: program?.milestones && Number(program.milestones.firstCreatorRun), href: "/compose", action: "Compose" },
      { id: "first-referral", title: "Qualify your first referral", detail: "Invite a wallet that completes its first eligible run.", icon: "plus", target: 1,
        progress: program?.referral.qualified, href: "#referrals", action: "Invite" },
    ],
  };
}

const isDone = ({ progress, target }: Mission) => (progress ?? 0) >= target;

/**
 * When a one-time mission is newly complete since this browser last saw the wallet's missions, a
 * swallow brings the seed to it and a toast names it. The first visit only records what is done.
 */
function useOnceCelebration(account: string | undefined, once: Mission[], ready: boolean, card: React.RefObject<HTMLElement | null>) {
  const toast = useToast();
  const doneKey = once.filter(isDone).map((m) => m.id).join(",");
  useEffect(() => {
    if (!account || !ready) return;
    const key = `jebi:moi:once:${account.toLowerCase()}`;
    let seen: string[] | null = null;
    try { const raw = localStorage.getItem(key); seen = raw === null ? null : raw.split(",").filter(Boolean); } catch { return; }
    const done = doneKey ? doneKey.split(",") : [];
    try { localStorage.setItem(key, done.join(",")); } catch { /* private mode: nothing to remember */ }
    if (seen === null) return;
    const fresh = once.find((m) => done.includes(m.id) && !seen!.includes(m.id));
    if (!fresh || !card.current) return;
    const lamp = card.current.querySelector(`[data-mission="${fresh.id}"] .mission-mark`);
    void deliverSeed(card.current, lamp, () => toast({ title: "Mission complete", body: fresh.title, tone: "success" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- celebrate once per change in what is done
  }, [account, ready, doneKey]);
}

export function Missions({ account, program, loading, failed, locked, onConnect, linkX }: {
  account?: string;
  program?: MoiProgramState;
  loading: boolean;
  /** The query, when it failed: without it the rows below would read as if nothing was done. */
  failed?: { isFetching: boolean; refetch: () => unknown };
  /** Missions only count once the wallet is connected and, where required, X is linked. */
  locked?: "connect" | "link-x";
  onConnect: () => void;
  linkX?: ReactNode;
}) {
  const [period, setPeriod] = useState<(typeof periods)[number]["key"] | "all">("all");
  // The first rows arrive in turn; changing the filter only swaps them.
  const [filtered, setFiltered] = useState(false);
  const [hideCompleted, setHideCompleted] = useState(false);
  const card = useRef<HTMLElement>(null);
  const groups = missionGroups(program);
  const all = [...groups.daily, ...groups.weekly, ...groups.once];
  useOnceCelebration(account, groups.once, !!program && !locked, card);

  return (
    <section ref={card} id="missions" className="panel points-card points-missions min-w-0 scroll-mt-24" aria-labelledby="moi-missions">
      <div className="points-card-head">
        <h2 id="moi-missions" className="h-item">MOI missions</h2>
        <span className="meta num">{locked ? "Preview" : program ? `${all.filter(isDone).length}/${all.length} done` : ""}</span>
      </div>
      {locked === "connect" && (
        <div className="callout mb-3 flex-wrap items-center"><Icon name="wallet" /><span className="flex-1 basis-[12rem]">Connect your wallet to track missions.</span><button type="button" className="btn btn-light btn-sm" onClick={onConnect}>Connect wallet</button></div>
      )}
      {locked === "link-x" && (
        <div className="callout mb-3 items-center"><Icon name="info" /><span className="flex-1">Link X to verify your account for the MOI program.</span>{linkX}</div>
      )}
      <div className="points-filters" role="group" aria-label="Mission frequency">
        {[{ key: "all", title: "All" } as const, ...periods].map(({ key, title }) => (
          <button key={key} type="button" className="btn btn-ghost btn-sm" aria-pressed={period === key} onClick={() => { setFiltered(true); setPeriod(key); }}>{title}</button>
        ))}
        <label className="points-hide">
          <input type="checkbox" checked={hideCompleted} onChange={(event) => setHideCompleted(event.target.checked)} disabled={!program} className="check" />
          Hide completed
        </label>
      </div>
      {loading ? <MissionsSkeleton /> : failed ? (
        <div className="callout callout-danger mt-4 items-center" role="alert">
          <Icon name="alert" /><span className="flex-1">Your missions could not be loaded.</span><RetryButton query={failed} />
        </div>
      ) : (
        <div key={period} className={filtered ? "points-enter grid" : "grid"}>
          {periods.filter(({ key }) => period === "all" || key === period).map(({ key, title, reset }) => {
            const rows = groups[key];
            const completed = rows.filter(isDone).length;
            const visible = hideCompleted ? rows.filter((m) => !isDone(m)) : rows;
            return (
              <section key={key} className="points-mission-group" aria-labelledby={`mission-${key}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 id={`mission-${key}`} className="text-[14px]">{title}{program && <span className="num ml-2 text-[12px] text-text-muted">{completed}/{rows.length}</span>}</h3>
                  {reset && <span className="meta">{reset}</span>}
                </div>
                <ul ref={filtered ? undefined : arrive}>
                  {visible.map((item) => <MissionRow key={item.id} item={item} index={all.findIndex((m) => m.id === item.id)} locked={!!locked} />)}
                </ul>
                {!visible.length && <p className="flex items-center gap-2 pt-3 text-[14px] text-text-muted"><Icon name="check" /> All missions in this group are complete.</p>}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** Three headed groups with one, one and three missions, as loaded. */
function MissionsSkeleton() {
  return (
    <div role="status" aria-label="Loading your missions">
      {[1, 1, 3].map((rows, g) => (
        <div key={g} className="points-mission-group">
          <div className="mb-1 flex h-[21px] items-center justify-between"><div className="skeleton h-3.5 w-20" />{g < 2 && <div className="skeleton h-3 w-32" />}</div>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="points-mission" style={{ "--i": g + i } as React.CSSProperties}>
              <div className="skeleton h-8 w-8" style={{ borderRadius: "50%" }} />
              <div className="grid h-[46px] content-center gap-2.5"><div className="skeleton h-3.5 w-2/5" /><div className="skeleton h-3 w-3/5" /></div>
              <div className="points-mission-end"><div className="skeleton h-4 w-20" /></div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function MissionRow({ item, index, locked }: { item: Mission; index: number; locked: boolean }) {
  const { id, title, detail, icon, target, progress, href, action } = item;
  const complete = !locked && progress !== undefined && progress >= target;
  const counted = !locked && progress !== undefined;
  return (
    <li className="points-mission" style={{ "--i": index } as React.CSSProperties} data-mission={id} data-locked={locked || undefined}>
      <span className={`mission-mark ${complete ? "text-success" : "text-amber-text"}`}><Icon name={complete ? "check" : icon} /></span>
      <div className="min-w-0">
        <h4 className="text-[15px] font-medium">{title}</h4>
        <p className="meta mt-1">{detail}</p>
        {target > 1 && <progress ref={fillMeter} aria-label={title} className="moi-meter mt-2 max-w-56" value={counted ? Math.min(progress!, target) : 0} max={target} />}
      </div>
      <div className="points-mission-end">
        {target > 1 && counted && <span className="num text-[13px] text-text-muted">{`${Math.min(progress!, target)}/${target}`}</span>}
        {locked ? null : complete ? <span className="flex items-center gap-1 text-[13px] text-success"><Icon name="check" size={14} />Completed</span>
          : <Link className="btn btn-quiet btn-sm" href={href}>{action}</Link>}
      </div>
    </li>
  );
}
