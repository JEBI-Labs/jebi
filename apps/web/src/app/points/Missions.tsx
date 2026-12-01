"use client";

import Link from "next/link";
import { useState } from "react";
import { MOI_PROGRAM } from "@jebi/core";
import type { MoiProgramState } from "@/lib/moi-program";
import { Icon, type IconName } from "../_components/ui/Icon";

const periods = [
  { key: "daily", title: "Daily", reset: "Resets at 00:00 UTC" },
  { key: "weekly", title: "Weekly", reset: "Resets Monday at 00:00 UTC" },
  { key: "once", title: "One-time", reset: null },
] as const;

type Mission = {
  title: string;
  detail: string;
  icon: IconName;
  target: number;
  progress?: number;
  href: string;
  action: string;
};

export function Missions({ program }: { program?: MoiProgramState }) {
  const [period, setPeriod] = useState<(typeof periods)[number]["key"] | "all">("all");
  const [hideCompleted, setHideCompleted] = useState(false);
  const groups: Record<(typeof periods)[number]["key"], Mission[]> = {
    daily: [{
      title: "Run a card today", detail: "Complete a card run that earns MOI on GIWA Sepolia.", icon: "cards",
      target: MOI_PROGRAM.dailyRuns, progress: program?.daily.runs, href: "/explore", action: "Browse cards",
    }],
    weekly: [{
      title: `Run ${MOI_PROGRAM.weeklyRuns} cards this week`, detail: "Count one run per credited transaction, including batches.", icon: "grid",
      target: MOI_PROGRAM.weeklyRuns, progress: program?.weekly.runs, href: "/explore", action: "Browse cards",
    }],
    once: [
      { title: "Complete your first run", detail: "Earn your first execution credit on GIWA Sepolia.", icon: "seed", target: 1,
        progress: program?.milestones && Number(program.milestones.firstRun), href: "/explore", action: "Explore" },
      { title: "Get your first creator credit", detail: "Have another wallet run one of your published cards.", icon: "cards", target: 1,
        progress: program?.milestones && Number(program.milestones.firstCreatorRun), href: "/compose", action: "Compose" },
      { title: "Qualify your first referral", detail: "Invite a wallet that completes its first eligible run.", icon: "plus", target: 1,
        progress: program?.referral.qualified, href: "#referrals", action: "Invite" },
    ],
  };

  return (
    <section id="missions" className="min-w-0 scroll-mt-24" aria-labelledby="moi-missions">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="moi-missions" className="h-section">MOI missions</h2>
        <label className="flex items-center gap-2 text-[13px] text-text-muted">
          <input type="checkbox" checked={hideCompleted} onChange={(event) => setHideCompleted(event.target.checked)} disabled={!program} className="accent-amber-text" />
          Hide completed
        </label>
      </div>
      <div className="my-4 flex w-fit flex-wrap gap-1 rounded-xl border border-line bg-surface p-1" role="group" aria-label="Mission frequency">
        {[{ key: "all", title: "All" } as const, ...periods].map(({ key, title }) => (
          <button key={key} type="button" className={`btn btn-sm ${period === key ? "btn-quiet" : "btn-ghost"}`} aria-pressed={period === key} onClick={() => setPeriod(key)}>{title}</button>
        ))}
      </div>
      <div className="grid gap-3">
        {periods.filter(({ key }) => period === "all" || key === period).map(({ key, title, reset }) => {
          const rows = groups[key];
          const completed = rows.filter(({ progress, target }) => (progress ?? 0) >= target).length;
          const visible = hideCompleted ? rows.filter(({ progress, target }) => (progress ?? 0) < target) : rows;
          return (
            <section key={key} className="panel panel-pad" aria-labelledby={`mission-${key}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                <h3 id={`mission-${key}`} className="h-item">{title}{program && <span className="num ml-2 text-[13px] text-text-muted">{completed}/{rows.length}</span>}</h3>
                {reset && <span className="meta">{reset}</span>}
              </div>
              <ul className="row-list">
                {visible.map((item) => <MissionRow key={item.title} item={item} />)}
              </ul>
              {!visible.length && <p className="flex items-center gap-2 pt-4 text-[14px] text-text-muted"><Icon name="check" /> All missions in this group are complete.</p>}
            </section>
          );
        })}
      </div>
    </section>
  );
}

function MissionRow({ item }: { item: Mission }) {
  const { title, detail, icon, target, progress, href, action } = item;
  const complete = progress !== undefined && progress >= target;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-4 last:pb-0 sm:flex-nowrap">
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-surface ${complete ? "text-success" : "text-amber-text"}`}><Icon name={complete ? "check" : icon} /></span>
      <div className="min-w-24 flex-1">
        <h4 className="text-[15px] font-medium">{title}</h4>
        <p className="meta mt-1">{detail}</p>
        {progress !== undefined && target > 1 && <progress aria-label={title} className="moi-meter mt-2" value={Math.min(progress, target)} max={target} />}
      </div>
      <div className="ml-12 flex items-center gap-2 sm:ml-0">
        {progress !== undefined && target > 1 && <span className="num text-[13px] text-text-muted">{Math.min(progress, target)}/{target}</span>}
        {complete ? <span className="text-[13px] text-success">Completed</span> : <Link className="btn btn-quiet btn-sm" href={href}>{action}<Icon name="arrow-right" size={13} /></Link>}
      </div>
    </li>
  );
}
