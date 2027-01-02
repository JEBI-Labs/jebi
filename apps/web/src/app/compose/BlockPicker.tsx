"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ComposerBlock } from "../_lib/blocks";
import { CATEGORY_LABELS, chainName } from "../_lib/site";
import { Select } from "../_components/ui/Select";
import { Icon } from "../_components/ui/Icon";

/** Rows shown before "Show all". */
export const FIRST_ROWS = 6;

/** "Giwater Finance" → "Giwater": the chip names the project, not its company suffix. */
export function projectChipLabel(name: string): string {
  return name.split(/\s+/)[0] || name;
}

/** Projects in registry order, with how many of `blocks` each has. */
export function projectCounts(all: ComposerBlock[], blocks: ComposerBlock[]): { id: string; label: string; count: number }[] {
  const order = new Map<string, { id: string; label: string; count: number }>();
  for (const b of all) if (!order.has(b.project.id)) order.set(b.project.id, { id: b.project.id, label: projectChipLabel(b.project.name), count: 0 });
  for (const b of blocks) {
    const p = order.get(b.project.id);
    if (p) p.count += 1;
  }
  return [...order.values()];
}

export function filterBlocks(blocks: ComposerBlock[], { search, category, project }: { search: string; category: string; project: string }): ComposerBlock[] {
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  return blocks.filter((b) => {
    if (category && b.category !== category) return false;
    if (project && b.project.id !== project) return false;
    const hay = [b.id, b.name, b.description, b.category, b.project.name].join(" ").toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}

/**
 * The shelf of blocks: search, a type select and project chips over compact rows. The first six
 * show; "Show all" opens the rest in a scroll area that keeps the page short.
 */
export function BlockPicker({
  blocks, full, feeLabel, countOf, onAdd,
}: {
  blocks: ComposerBlock[];
  /** The card has every stage it can hold: Add is off. */
  full: boolean;
  /** "1%" when routed blocks carry the JEBI commission. */
  feeLabel: string | null;
  countOf: (id: string) => number;
  onAdd: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [project, setProject] = useState("");
  const [expanded, setExpanded] = useState(false);
  // The scroll area reached its end, for the current search and filters only: a new filter is a new
  // list from the top, so the flag is kept with the filters it was measured under.
  const filterKey = `${search}\u0000${category}\u0000${project}`;
  const [endFor, setEndFor] = useState<string | null>(null);
  const atEnd = endFor === filterKey;
  const scroller = useRef<HTMLDivElement>(null);
  // Rows arrive one by one when the shelf first shows. Once someone searches or filters, the list
  // just changes: rows that animate on every keystroke get in the way of reading them.
  const [arriving, setArriving] = useState(true);
  const narrow = (apply: () => void) => { setArriving(false); apply(); };
  const [rowHeight, setRowHeight] = useState<number | null>(null);

  const categories = useMemo(() => [...new Set(blocks.map((b) => b.category))], [blocks]);
  const categoryOptions = [{ value: "", label: "All types" }, ...categories.map((c) => ({ value: c, label: CATEGORY_LABELS[c] ?? c }))];
  // Chip counts follow the search and type, so a chip never promises rows that are not there.
  const beforeProject = useMemo(() => filterBlocks(blocks, { search, category, project: "" }), [blocks, search, category]);
  const projects = useMemo(() => projectCounts(blocks, beforeProject), [blocks, beforeProject]);
  const results = useMemo(() => (project ? beforeProject.filter((b) => b.project.id === project) : beforeProject), [beforeProject, project]);

  const capped = !expanded && results.length > FIRST_ROWS;
  const shown = capped ? results.slice(0, FIRST_ROWS) : results;
  const scrolls = expanded && results.length > FIRST_ROWS;

  // Any new search or filter starts from the top of the list.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [search, category, project]);

  // About six and a half rows show in the scroll area, so the cut row says "there is more".
  useEffect(() => {
    const first = scroller.current?.querySelector("li");
    if (scrolls && first) setRowHeight(first.getBoundingClientRect().height);
  }, [scrolls]);

  const clear = () => { setSearch(""); setCategory(""); setProject(""); };
  const onScroll = () => {
    const el = scroller.current;
    if (el) setEndFor(el.scrollTop + el.clientHeight >= el.scrollHeight - 4 ? filterKey : null);
  };

  return (
    <div>
      <div className="flex flex-wrap gap-3">
        <label className="search-wrap block min-w-[220px] flex-1">
          <span className="sr-only">Search blocks</span>
          <Icon name="search" />
          <input className="input input-search" type="search" placeholder="Search blocks: bridge, mint, swap, Ammora…" value={search} onChange={(e) => narrow(() => setSearch(e.target.value))} />
        </label>
        <Select className="w-[180px]" label="Type" value={category} onChange={(v) => narrow(() => setCategory(v))} options={categoryOptions} />
      </div>

      <div className="filter-chips mt-3" role="group" aria-label="Filter by project" data-testid="project-chips">
        <button type="button" className="filter-chip" aria-pressed={project === ""} onClick={() => narrow(() => setProject(""))}>
          All <span className="num">{beforeProject.length}</span>
        </button>
        {projects.map((p) => (
          <button
            key={p.id}
            type="button"
            className="filter-chip"
            aria-pressed={project === p.id}
            disabled={p.count === 0 && project !== p.id}
            onClick={() => narrow(() => setProject(project === p.id ? "" : p.id))}
          >
            {p.label} <span className="num">{p.count}</span>
          </button>
        ))}
      </div>

      <p className="meta mt-4" aria-live="polite" data-testid="block-count">
        <span>
          {capped
            ? <><span className="num">{shown.length}</span> of <span className="num">{results.length}</span> blocks</>
            : <><span className="num">{results.length}</span> {results.length === 1 ? "block" : "blocks"}</>}
        </span>
        {full && <span className="warn">The card is full</span>}
      </p>

      {results.length === 0 ? (
        <div className="panel panel-pad mt-3 flex flex-col items-start gap-3">
          <p className="text-[15px] text-text-muted">No block matches this search.</p>
          <button type="button" className="btn btn-quiet btn-sm" onClick={clear}>Clear search</button>
        </div>
      ) : (
        <>
          <div
            ref={scroller}
            className={`block-scroll mt-1${scrolls ? " is-scrolling" : ""}`}
            data-end={atEnd || undefined}
            style={scrolls && rowHeight ? { maxHeight: Math.round(rowHeight * 6.5) } : undefined}
            onScroll={scrolls ? onScroll : undefined}
          >
            <ul className={`row-list reveal${arriving ? " stagger" : ""}`} data-stagger="" data-testid="block-list" id="block-list">
              {shown.map((b, i) => (
                // The rows "Show all" adds start their own count.
                <li key={b.id} style={{ "--i": Math.min(i < FIRST_ROWS ? i : i - FIRST_ROWS, 11) } as React.CSSProperties}>
                  <BlockRow block={b} feeLabel={feeLabel} disabled={full} onAdd={() => onAdd(b.id)} count={countOf(b.id)} />
                </li>
              ))}
            </ul>
          </div>
          {results.length > FIRST_ROWS && (
            <button
              type="button"
              className="btn btn-quiet btn-sm mt-3"
              aria-expanded={expanded}
              aria-controls="block-list"
              data-testid="show-all-blocks"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "Show fewer" : <span>Show all <span className="num">{results.length}</span> blocks</span>}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** A part on the shelf: one block of the registry, its facts on one line, the description cut to one. */
function BlockRow({ block: b, feeLabel, disabled, onAdd, count }: { block: ComposerBlock; feeLabel: string | null; disabled: boolean; onAdd: () => void; count: number }) {
  // A tick for a moment: on a phone the card being built is off screen when Add is pressed.
  const [added, setAdded] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const add = () => {
    onAdd();
    setAdded(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAdded(false), 1000);
  };
  return (
    <div className="block-row group flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p className="block-row-title truncate">{b.name}</p>
        <p className="block-row-desc" title={b.description}>{b.description}</p>
        <p className="meta block-row-meta">
          {b.project.verified ? <span className="ok">Verified</span> : <span className="warn">Unverified</span>}
          <span>{b.project.name}</span>
          <span>{CATEGORY_LABELS[b.category] ?? b.category}</span>
          <span>{chainName(b.chainId)}</span>
          {b.routed && feeLabel && <span>Commission {feeLabel}</span>}
          {b.referral && <span>You are the referrer</span>}
          {b.gated && <span>Needs Dojang</span>}
          {b.needsApproval && <span>Token approval</span>}
        </p>
      </div>
      <button
        type="button"
        className="btn btn-quiet btn-sm block-row-add shrink-0"
        data-copied={added || undefined}
        onClick={add}
        disabled={disabled}
        aria-label={`Add ${b.name}${count > 0 ? ` again (${count} in the card)` : ""}`}
      >
        <Icon name={added ? "check" : "plus"} /> {count > 0 ? <>Add again <span className="num text-text-subtle">{count}</span></> : "Add"}
      </button>
    </div>
  );
}
