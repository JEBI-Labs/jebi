"use client";

import { useQuery } from "@tanstack/react-query";
import type { CardItem, CardsPage } from "../data";
import { useInView, useTween } from "./motion";

/** At most this many pages of GET /api/cards (50 each) are read; past it the figure says "N+". */
const MAX_PAGES = 6;

interface CardTotals { cards: number; runs: number; creators: number; more: boolean }

async function cardTotals(): Promise<CardTotals> {
  const items: CardItem[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const sp = new URLSearchParams({ limit: "50" });
    if (cursor) sp.set("cursor", cursor);
    const res = await fetch(`/api/cards?${sp}`);
    if (!res.ok) throw new Error(`cards ${res.status}`);
    const page = (await res.json()) as CardsPage;
    items.push(...page.items);
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor && pages < MAX_PAGES);
  return {
    cards: items.length,
    // `executions`: verified runs of the card (one points claim per confirmed transaction).
    runs: items.reduce((n, c) => n + (c.executions ?? 0), 0),
    creators: new Set(items.map((c) => c.creator.toLowerCase())).size,
    more: !!cursor,
  };
}

async function registryTotals(): Promise<{ blocks: number; projects: number }> {
  const res = await fetch("/api/registry");
  if (!res.ok) throw new Error(`registry ${res.status}`);
  const body = (await res.json()) as { blocks: Array<{ project: { id: string } }> };
  return { blocks: body.blocks.length, projects: new Set(body.blocks.map((b) => b.project.id)).size };
}

function Count({ value, plus, label, run }: { value: number; plus?: boolean; label: string; run: boolean }) {
  const shown = useTween(run ? value : 0, 1100, true, 0);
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
 * Figures read live from the public API when the strip scrolls into view. A figure whose request
 * fails is left out; nothing is estimated.
 */
export function LiveNumbers() {
  const [ref, inView] = useInView<HTMLUListElement>({ rootMargin: "200px" });
  const reg = useQuery({ queryKey: ["landing", "registry"], queryFn: registryTotals, enabled: inView, staleTime: 5 * 60_000, retry: 1 });
  const cards = useQuery({ queryKey: ["landing", "cards"], queryFn: cardTotals, enabled: inView, staleTime: 60_000, retry: 1 });

  const figures: Array<{ key: string; label: string; loading: boolean; value?: number; plus?: boolean }> = [
    { key: "blocks", label: "Blocks in the registry", loading: !reg.data && !reg.isError, value: reg.data?.blocks },
    { key: "projects", label: "Projects with blocks", loading: !reg.data && !reg.isError, value: reg.data?.projects },
    { key: "cards", label: "Cards published", loading: !cards.data && !cards.isError, value: cards.data?.cards, plus: cards.data?.more },
    { key: "runs", label: "Verified runs", loading: !cards.data && !cards.isError, value: cards.data?.runs, plus: cards.data?.more },
    { key: "creators", label: "Card creators", loading: !cards.data && !cards.isError, value: cards.data?.creators, plus: cards.data?.more },
  ];
  const shown = figures.filter((f) => f.loading || f.value !== undefined);

  return (
    <ul ref={ref} className="nums" aria-busy={shown.some((f) => f.loading) || undefined}>
      {shown.map((f) =>
        f.loading ? <Skeleton key={f.key} label={f.label} /> : <Count key={f.key} value={f.value!} plus={f.plus} label={f.label} run={inView} />,
      )}
    </ul>
  );
}
