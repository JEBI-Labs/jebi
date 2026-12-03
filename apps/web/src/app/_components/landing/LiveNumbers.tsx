"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { OverallStats } from "../../_lib/stats-client";
import { Seal } from "../ui/Icon";
import { useArrival, useCountUp, useInView } from "./motion";

interface CardTotals { cards: number; runs: number; creators: number }

/** One request: GET /api/stats counts every card, creator and run on the server (no paging). */
async function cardTotals(): Promise<CardTotals> {
  const res = await fetch("/api/stats");
  if (!res.ok) throw new Error(`stats ${res.status}`);
  const { totals } = (await res.json()) as OverallStats;
  // `runs`: router events plus verified runs of blocks called directly, each transaction once.
  return { cards: totals.cardsPublished, runs: totals.runs, creators: totals.creators };
}

async function registryTotals(): Promise<{ blocks: number; projects: number }> {
  const res = await fetch("/api/registry");
  if (!res.ok) throw new Error(`registry ${res.status}`);
  const body = (await res.json()) as { blocks: Array<{ project: { id: string } }> };
  return { blocks: body.blocks.length, projects: new Set(body.blocks.map((b) => b.project.id)).size };
}

function Count({ value, plus, label, run }: { value: number; plus?: boolean; label: string; run: boolean }) {
  const shown = useCountUp(value, run);
  return (
    <li className="nums-item">
      <span className="figure block" aria-hidden="true">{Math.round(shown).toLocaleString("en-US")}{plus ? "+" : ""}</span>
      <span className="sr-only">{value.toLocaleString("en-US")}{plus ? " or more" : ""} </span>
      <span className="label mt-3 block">{label}</span>
    </li>
  );
}

function Skeleton({ label }: { label: string }) {
  return (
    <li className="nums-item" aria-label={`Loading: ${label}`}>
      <div className="skeleton nums-skel" />
      <div className="skeleton mt-3 h-3 w-24" />
    </li>
  );
}

/**
 * Figures read live from the public API as the strip approaches; each counts up from 0 to its value
 * (1.8 s, ease-out) once the strip is well inside the viewport, and the Dojang seal is stamped when
 * they land. When the strip has fully left the viewport the figures go back to 0 and play again on
 * the next visit. Reduced motion: final values and the seal, no motion. A figure whose request fails
 * is left out; nothing is estimated.
 */
export function LiveNumbers() {
  // Fetch a little before the strip arrives; count up only once it is well inside the viewport, so
  // the figures are seen going from 0 to their value.
  const [ref, near] = useInView<HTMLDivElement>({ rootMargin: "200px" });
  const [stripRef, arrived] = useArrival<HTMLUListElement>();
  const reg = useQuery({ queryKey: ["landing", "registry"], queryFn: registryTotals, enabled: near, staleTime: 5 * 60_000, retry: 1 });
  const cards = useQuery({ queryKey: ["landing", "cards"], queryFn: cardTotals, enabled: near, staleTime: 60_000, retry: 1 });

  const figures: Array<{ key: string; label: string; loading: boolean; value?: number; plus?: boolean }> = [
    { key: "blocks", label: "Blocks in the registry", loading: !reg.data && !reg.isError, value: reg.data?.blocks },
    { key: "projects", label: "Projects with blocks", loading: !reg.data && !reg.isError, value: reg.data?.projects },
    { key: "cards", label: "Cards published", loading: !cards.data && !cards.isError, value: cards.data?.cards },
    { key: "runs", label: "Runs on GIWA", loading: !cards.data && !cards.isError, value: cards.data?.runs },
    { key: "creators", label: "Card creators", loading: !cards.data && !cards.isError, value: cards.data?.creators },
  ];
  const shown = figures.filter((f) => f.loading || f.value !== undefined);

  return (
    <div ref={ref}>
      <ul ref={stripRef} className="nums" data-count={arrived ? "run" : "ready"} aria-busy={shown.some((f) => f.loading) || undefined}>
        {shown.map((f) =>
          f.loading ? <Skeleton key={f.key} label={f.label} /> : <Count key={f.key} value={f.value!} plus={f.plus} label={f.label} run={arrived} />,
        )}
        {/* Brand art, not a figure: the seal every card carries. Phones: the empty cell of the
            two-column grid (an even position only); wider: stamped under the last figure. */}
        {shown.length > 0 && <li className="nums-seal" aria-hidden="true"><Seal className="nums-seal-art" /></li>}
      </ul>
      <p className="mt-6 text-[14px] text-text-muted">
        <Link className="link" href="/registry/performance">See how each block performs</Link>: runs, wallets and commission per block, updated live.
      </p>
    </div>
  );
}
