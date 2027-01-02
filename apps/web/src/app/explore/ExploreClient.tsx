"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CATEGORY_LABELS } from "../_lib/site";
import { cardMetaKey, fetchCardMeta, useCardMeta, useCardsInfinite, type CardItem } from "../_components/data";
import { RunnableCard } from "../_components/RunnableCard";
import { CardDetails } from "../_components/CardDetails";
import { CardFan, Pager } from "../_components/CardFan";
import { SwipeDeck } from "../_components/SwipeDeck";
import { Select } from "../_components/ui/Select";
import { Segmented, Tabs } from "../_components/ui/Segmented";
import { Dialog } from "../_components/ui/Dialog";
import { Icon } from "../_components/ui/Icon";
import { CardSkeleton, useIsNarrow } from "../_components/ui/bits";
import { CardSpotlight } from "./CardSpotlight";
import { useToast } from "../_components/ui/Toast";
import { arriveInTurn } from "./arrive";
import { ExploreSkeleton } from "./ExploreSkeleton";

export interface BlockLite {
  id: string;
  category: string;
  projectId: string;
  projectName: string;
}

type View = "fan" | "grid";

/** "chain" is not a block category: it selects cards with more than one block. */
const CHAIN = "chain";

export function ExploreClient({ blocks }: { blocks: BlockLite[] }) {
  const pathname = usePathname();
  const sp = useSearchParams();

  const q = sp.get("q") ?? "";
  const category = sp.get("category") ?? "";
  const project = sp.get("project") ?? "";
  const verifiedOnly = sp.get("verified") === "1";
  const view: View = sp.get("view") === "grid" ? "grid" : "fan";

  const [qInput, setQInput] = useState(q);
  const typed = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const setParam = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") next.delete(k);
        else next.set(k, v);
      }
      const qs = next.toString();
      // Filters are client state: the native History API keeps useSearchParams in sync without a
      // navigation (and, unlike router.replace, also when the last parameter is removed).
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
    },
    [pathname, sp],
  );

  // Debounced free-text search goes to the API (?q=); the other filters apply on the client.
  useEffect(() => {
    if (!typed.current || qInput.trim() === q) return;
    const t = setTimeout(() => {
      typed.current = false;
      setParam({ q: qInput.trim() || null });
    }, 300);
    return () => clearTimeout(t);
  }, [q, qInput, setParam]);

  const byBlock = useMemo(() => new Map(blocks.map((b) => [b.id, b])), [blocks]);
  const projects = useMemo(() => {
    const m = new Map<string, string>();
    blocks.forEach((b) => m.set(b.projectId, b.projectName));
    return [...m.entries()];
  }, [blocks]);
  const categories = useMemo(() => [...new Set(blocks.map((b) => b.category))], [blocks]);

  const list = useCardsInfinite(q, 20);
  const all = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const filtered = useMemo(
    () =>
      all.filter((c) => {
        if (verifiedOnly && !(c.stages.length > 0 && c.stages.every((s) => s.projectVerified))) return false;
        const info = c.stages.map((s) => (s.blockId ? byBlock.get(s.blockId) : undefined));
        if (category === CHAIN ? c.stages.length < 2 : category && !info.some((b) => b?.category === category)) return false;
        if (project && !info.some((b) => b?.projectId === project)) return false;
        return true;
      }),
    [all, byBlock, category, project, verifiedOnly],
  );
  const filtering = verifiedOnly || !!category || !!project;
  // Where each card stands within its own page of results: a page loaded later arrives from 0 again.
  const turns = useMemo(() => {
    const pageOf = new Map(list.data?.pages.flatMap((p, n) => p.items.map((c) => [c.shortId, n] as const)) ?? []);
    const seen = new Map<number | undefined, number>();
    return filtered.map((c) => {
      const page = pageOf.get(c.shortId);
      const turn = seen.get(page) ?? 0;
      seen.set(page, turn + 1);
      return turn;
    });
  }, [filtered, list.data]);

  // With client-side filters, keep pulling pages until something matches (bounded).
  const autoPages = useRef(0);
  useEffect(() => {
    autoPages.current = 0;
  }, [q, category, project, verifiedOnly]);
  useEffect(() => {
    if (filtering && filtered.length < 6 && list.hasNextPage && !list.isFetchingNextPage && !list.isFetchNextPageError && autoPages.current < 5) {
      autoPages.current += 1;
      void list.fetchNextPage();
    }
  }, [filtered.length, filtering, list]);

  const narrow = useIsNarrow();
  const toast = useToast();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [chosen, setChosen] = useState<CardItem | undefined>();
  const queryClient = useQueryClient();

  // A failed load also raises a toast with Retry, so it is noticed from anywhere on the page.
  // When only the next page failed, the cards already on screen stay and Retry asks for that page.
  const { refetch, fetchNextPage, isFetchNextPageError: moreFailed, errorUpdatedAt } = list;
  const failed = list.isError && !list.data;
  useEffect(() => {
    if (!list.isError) return;
    toast({
      tone: "error",
      title: moreFailed ? "More cards could not be loaded" : "Cards could not be loaded",
      action: { label: "Retry", onClick: () => void (moreFailed ? fetchNextPage() : refetch()) },
    });
  }, [list.isError, errorUpdatedAt, moreFailed, fetchNextPage, refetch, toast]);

  // Warm the neighbour of the chosen card.
  useEffect(() => {
    if (!chosen) return;
    const next = filtered[filtered.findIndex((c) => c.shortId === chosen.shortId) + 1];
    if (next) void queryClient.prefetchQuery({ queryKey: cardMetaKey(next.shortId), queryFn: () => fetchCardMeta(next.shortId), staleTime: 60_000 });
  }, [chosen, filtered, queryClient]);

  const categoryOptions = [
    { value: "", label: "All types" },
    { value: CHAIN, label: "Chain calls" },
    ...categories.map((c) => ({ value: c, label: c === "transfer" ? "Tips" : CATEGORY_LABELS[c] ?? c })),
  ];
  const projectOptions = [{ value: "", label: "All projects" }, ...projects.map(([id, name]) => ({ value: id, label: name }))];
  const loading = list.isLoading || (filtering && filtered.length === 0 && list.isFetchingNextPage);
  const searching = !!q || filtering;
  const activeFilters = [q, category, project, verifiedOnly ? "1" : ""].filter(Boolean).length;
  const clearFilters = () => {
    typed.current = false;
    setQInput("");
    window.history.replaceState(null, "", view === "grid" ? `${pathname}?view=grid` : pathname);
  };
  const deckKey = `${q}|${category}|${project}|${verifiedOnly}`;

  const search = (
    <div className="search-wrap min-w-0 flex-1">
      <Icon name="search" />
      <input
        ref={searchRef}
        aria-label="Search cards"
        className="input input-search"
        type="search"
        value={qInput}
        onChange={(e) => {
          typed.current = true;
          setQInput(e.target.value);
        }}
        placeholder="Search by title or description"
      />
      {qInput && (
        <button
          type="button" className="btn btn-ghost btn-icon search-clear absolute" aria-label="Clear search"
          onClick={() => {
            typed.current = false;
            setQInput("");
            setParam({ q: null });
            searchRef.current?.focus();
          }}
        >
          <Icon name="close" size={14} />
        </button>
      )}
    </div>
  );
  const verifiedSwitch = (
    <label className="control-label">
      <input type="checkbox" role="switch" className="switch" checked={verifiedOnly} onChange={(e) => setParam({ verified: e.target.checked ? "1" : null })} />
      Verified blocks only
    </label>
  );

  if (narrow === null) {
    return <ExploreSkeleton />;
  }

  if (narrow) {
    const tabs = [
      { value: "", label: "For you" },
      { value: CHAIN, label: "Chain calls" },
      ...categories.map((c) => ({ value: c, label: c === "transfer" ? "Tips" : CATEGORY_LABELS[c] ?? c })),
    ];
    return (
      <div className="deck-page">
        <h1 className="sr-only">Cards</h1>
        <div className="deck-tabs mx-auto" style={{ maxWidth: 480 }}>
          <Tabs label="Card type" value={category} onChange={(v) => setParam({ category: v || null })} options={tabs} />
          <button type="button" className="btn btn-ghost btn-icon relative flex-none" onClick={() => setFiltersOpen(true)} aria-haspopup="dialog">
            <span className="sr-only">Search and filters{activeFilters ? `, ${activeFilters} active` : ""}</span>
            <Icon name="search" />
            {(q || project || verifiedOnly) && <span className="seed-dot absolute right-2.5 top-2.5" aria-hidden="true" />}
          </button>
        </div>
        {!searching && <CardSpotlight className="mx-auto w-full max-w-[480px] px-5 pb-2" />}
        <SwipeDeck
          key={deckKey}
          items={filtered}
          loading={loading}
          error={failed}
          onRetry={() => list.refetch()}
          hasMore={!!list.hasNextPage}
          loadMore={() => !list.isFetchingNextPage && list.fetchNextPage()}
          searching={searching}
          onClear={clearFilters}
        />
        <Dialog open={filtersOpen} onClose={() => setFiltersOpen(false)} title="Search and filters" labelledBy="filters-title">
          <form
            role="search"
            className="mt-4 flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setParam({ q: qInput.trim() || null });
              setFiltersOpen(false);
            }}
          >
            {search}
            <Select label="Project" value={project} onChange={(v) => setParam({ project: v || null })} options={projectOptions} />
            {verifiedSwitch}
            <div className="mt-2 flex gap-2">
              <button type="submit" className="btn btn-light flex-1">Show cards</button>
              {activeFilters > 0 && (
                <button type="button" className="btn btn-quiet" onClick={() => { clearFilters(); setFiltersOpen(false); }}>Clear</button>
              )}
            </div>
          </form>
        </Dialog>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="container-page">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="h-page">Cards</h1>
            <p className="lede mt-3">Cards people composed from verified blocks. Each one runs right here with your wallet.</p>
          </div>
          <Segmented
            label="View"
            value={view}
            onChange={(v) => setParam({ view: v === "fan" ? null : v })}
            options={[
              { value: "fan", label: <><Icon name="cards" /> Fan</> },
              { value: "grid", label: <><Icon name="grid" /> Grid</> },
            ]}
          />
        </header>

        <form
          role="search"
          className="mt-8 flex flex-wrap items-center gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setParam({ q: qInput.trim() || null });
          }}
        >
          <div className="flex min-w-[260px] flex-1">{search}</div>
          <Select className="w-[180px]" label="Type" value={category} onChange={(v) => setParam({ category: v || null })} options={categoryOptions} />
          <Select className="w-[200px]" label="Project" value={project} onChange={(v) => setParam({ project: v || null })} options={projectOptions} />
          {verifiedSwitch}
        </form>
        {!searching && <CardSpotlight className="mt-6" />}
      </div>

      {view === "fan" ? (
        <section aria-label="Card fan" className="mt-6">
          <div className="relative overflow-hidden pb-12">
          <CardFan
            key={deckKey}
            items={filtered}
            loading={loading}
            error={failed}
            onRetry={() => list.refetch()}
            hasMore={!!list.hasNextPage}
            loadMore={() => !list.isFetchingNextPage && list.fetchNextPage()}
            onSelect={(item) => setChosen(item)}
            before={(pager) => (
              <div className="container-page flex items-center">
                <p className="meta" aria-live="polite">
                  <span>{loading ? "Loading cards" : failed ? "Not loaded" : `${filtered.length}${list.hasNextPage ? "+" : ""} ${filtered.length === 1 ? "card" : "cards"}`}</span>
                  {searching && !loading && !failed && <span>filtered</span>}
                </p>
                <Pager pager={pager} />
              </div>
            )}
            empty={<NoCards searching={searching} onClear={clearFilters} />}
          />
          </div>
          {chosen && filtered.length > 0 && !loading && (
            <div className="container-page mt-4">
              <FanDetails card={chosen} />
            </div>
          )}
        </section>
      ) : (
        <div className="container-page mt-8">
          {failed ? (
            <div className="callout callout-danger items-center" role="alert">
              <Icon name="alert" />
              <span className="flex-1">Cards could not be loaded.</span>
              <button type="button" className="btn btn-quiet btn-sm" onClick={() => list.refetch()}>Retry</button>
            </div>
          ) : !loading && filtered.length === 0 ? (
            <NoCards searching={searching} onClear={clearFilters} />
          ) : (
            <>
              {/* One list from skeleton to card, keyed by place: each place arrives once, 50 ms after the
                  one before, and keeps its skeleton until its own card is there. */}
              <ul className="card-grid stagger" aria-busy={loading || undefined} aria-label={loading ? "Loading cards" : "Cards"}>
                {loading
                  ? Array.from({ length: 8 }, (_, i) => (
                    <li key={i} style={{ "--i": i } as React.CSSProperties}>
                      <div className="flex h-full flex-col gap-3">
                        <CardSkeleton index={i} />
                        <div className="px-3 py-1"><div className="skeleton h-3 w-24" /></div>
                      </div>
                    </li>
                  ))
                  : filtered.map((c, i) => (
                    <li key={i} style={{ "--i": turns[i] } as React.CSSProperties}><GridItem key={c.shortId} card={c} index={turns[i]} lazy={i > 3} /></li>
                  ))}
              </ul>
              {!loading && list.hasNextPage && (
                <div className="mt-10 flex flex-col items-center gap-3">
                  {moreFailed && !list.isFetchingNextPage && <p className="text-[14px] text-danger">More cards could not be loaded.</p>}
                  <button type="button" className="btn btn-quiet" disabled={list.isFetchingNextPage} aria-busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                    {list.isFetchingNextPage && <span className="spinner" aria-hidden="true" />}
                    {list.isFetchingNextPage ? "Loading more…" : moreFailed ? "Retry" : "Load more cards"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** What stands behind the chosen card: creator, trust, runs, the blocks and sharing. */
function FanDetails({ card }: { card: CardItem }) {
  const meta = useCardMeta(card.shortId);
  return (
    <aside className="panel panel-pad mx-auto grid max-w-4xl gap-8 md:grid-cols-[1fr_1.1fr]" aria-label="Card details">
      <div>
        <h2 className="h-section" style={{ fontSize: 24 }}>{card.title}</h2>
        <p className="mt-3 text-[15px] leading-6 text-text-muted">{card.description}</p>
        <Link href={`/b/${card.shortId}`} className="btn btn-quiet btn-sm mt-6">
          Open card page
        </Link>
      </div>
      <CardDetails shortId={card.shortId} meta={meta.data} stages={card.stages} executions={card.executions} createdAt={card.createdAt} />
    </aside>
  );
}

/** Nothing to show: no card matches the search, or there are no cards at all. */
function NoCards({ searching, onClear }: { searching: boolean; onClear: () => void }) {
  return (
    <div className="panel panel-pad flex max-w-md flex-col items-start gap-3">
      <p className="h-item">{searching ? "No cards match these filters" : "No cards yet"}</p>
      <p className="text-[15px] text-text-muted">{searching ? "Try a broader search, or make the card you were looking for." : "Compose the first one from verified blocks."}</p>
      <div className="flex gap-2">
        <Link href="/compose" className="btn btn-light btn-sm">Compose a card</Link>
        {searching && <button type="button" className="btn btn-quiet btn-sm" onClick={onClear}>Clear filters</button>}
      </div>
    </div>
  );
}

function GridItem({ card, index, lazy }: { card: CardItem; index: number; lazy?: boolean }) {
  const meta = useCardMeta(card.shortId);
  // A card that replaces its skeleton fades in, in turn with the others that land at the same time.
  const slot = useRef<HTMLDivElement>(null);
  const waited = useRef(false);
  const there = !!meta.data;
  useLayoutEffect(() => {
    if (!there) waited.current = true;
    else if (waited.current) {
      waited.current = false;
      arriveInTurn(slot.current);
    }
  }, [there]);
  return (
    <article className="flex h-full flex-col gap-3">
      {meta.isLoading ? (
        <CardSkeleton label={`Loading ${card.title}`} index={index} />
      ) : meta.data ? (
        <div className="card-arrive"><div ref={slot}><RunnableCard meta={meta.data} lazy={lazy} /></div></div>
      ) : (
        <div className="callout callout-danger items-center" role="alert">
          <Icon name="alert" />
          <span className="flex-1">Could not load “{card.title}”.</span>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => meta.refetch()}>Retry</button>
        </div>
      )}
      <p className="meta px-3">
        <span><span className="num">{card.executions.toLocaleString("en-US")}</span> {card.executions === 1 ? "run" : "runs"}</span>
        <span>{new Date(card.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
      </p>
    </article>
  );
}
