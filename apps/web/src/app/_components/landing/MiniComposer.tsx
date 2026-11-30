"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { BakCard, cardKindOf } from "@jebi/ui";
import { CARD_PICTURES } from "../RunnableCard";
import { Icon } from "../ui/Icon";
import { previewMeta, suggestTitle, type LandingBlock } from "./preview";

const MAX = 3;
const DRAG_TYPE = "application/x-jebi-block";
/** The home page shows a few examples; the registry has the rest. */
const SHELF = 6;
const LEAD = /^(Mint|Buy|Bridge|Deposit|Join)\b/;

/** One block per project (its most telling one), then the rest in registry order, up to SHELF. */
function examples(blocks: LandingBlock[]): LandingBlock[] {
  const perProject = new Map<string, LandingBlock>();
  for (const b of blocks) {
    const cur = perProject.get(b.project.name);
    if (!cur || (!LEAD.test(cur.name) && LEAD.test(b.name))) perProject.set(b.project.name, b);
  }
  const out = [...perProject.values()];
  for (const b of blocks) if (out.length < SHELF && !out.includes(b)) out.push(b);
  return out.slice(0, SHELF);
}

/**
 * "Compose in ten seconds": pick up to three registry blocks and watch the card they make. The
 * preview is the real card component in preview mode; Compose opens with the same blocks
 * (/compose?blocks=…). No wallet is involved.
 */
export function MiniComposer({ blocks, composeMax }: { blocks: LandingBlock[]; composeMax: number }) {
  const byId = useMemo(() => new Map(blocks.map((b) => [b.id, b])), [blocks]);
  const shelf = useMemo(() => examples(blocks), [blocks]);
  const [picked, setPicked] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const chosen = picked.map((id) => byId.get(id)!).filter(Boolean);
  const full = picked.length >= MAX;

  const add = (id: string) => setPicked((p) => (p.length >= MAX ? p : [...p, id]));
  const removeAt = (i: number) => setPicked((p) => p.filter((_, j) => j !== i));
  const move = (i: number, d: number) =>
    setPicked((p) => {
      const j = i + d;
      if (j < 0 || j >= p.length) return p;
      const n = [...p];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });

  const meta = chosen.length ? previewMeta(chosen) : null;
  const kind = cardKindOf(meta?.stages);
  const href = `/compose${picked.length ? `?blocks=${picked.map(encodeURIComponent).join(",")}` : ""}`;

  return (
    <div className="mc">
      <div className="mc-build">
        <div className="mc-shelf" role="group" aria-label="Registry blocks">
          {shelf.map((b) => (
            <button
              key={b.id}
              type="button"
              className="mc-chip"
              draggable={!full}
              disabled={full}
              onClick={() => add(b.id)}
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, b.id);
                e.dataTransfer.effectAllowed = "copy";
              }}
              aria-label={`Add ${b.name} (${b.project.name})`}
            >
              <Icon name="plus" size={14} />
              <span>{b.name}</span>
              <span className="mc-chip-proj">{b.project.name}</span>
            </button>
          ))}
          {blocks.length > shelf.length && (
            <Link href="/registry" className="mc-chip mc-chip-more" data-testid="mc-explore">
              <span>Explore all {blocks.length} blocks</span>
              <Icon name="arrow-right" size={14} />
            </Link>
          )}
        </div>

        <div
          className="mc-strip"
          data-over={over || undefined}
          onDragOver={(e) => {
            if (full || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const id = e.dataTransfer.getData(DRAG_TYPE);
            if (byId.has(id)) add(id);
          }}
        >
          <p className="label">Your card <span className="num">{picked.length}/{MAX}</span></p>
          <ol className="mc-slots" aria-live="polite">
            {Array.from({ length: MAX }, (_, i) => {
              const b = chosen[i];
              if (!b) {
                return (
                  <li key={`slot-${i}`} className="mc-slot mc-slot-empty">
                    <span className="mc-slot-n num">{i + 1}</span>
                    <span>{i === picked.length ? (i === 0 ? "Pick a block above" : "Add another to chain it") : ""}</span>
                  </li>
                );
              }
              return (
                <li key={`${b.id}-${i}`} className="mc-slot">
                  <span className="mc-slot-n num">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium text-text">{b.name}</span>
                    <span className="block truncate text-[12px] text-text-subtle">{b.project.name}</span>
                  </span>
                  <span className="mc-slot-tools">
                    <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${b.name} earlier`}><Icon name="arrow-up" size={14} /></button>
                    <button type="button" onClick={() => move(i, 1)} disabled={i === chosen.length - 1} aria-label={`Move ${b.name} later`}><Icon name="arrow-down" size={14} /></button>
                    <button type="button" onClick={() => removeAt(i)} aria-label={`Remove ${b.name}`}><Icon name="close" size={14} /></button>
                  </span>
                </li>
              );
            })}
          </ol>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Link href={href} className="btn btn-light btn-sm" aria-disabled={picked.length === 0 || undefined} onClick={(e) => picked.length === 0 && e.preventDefault()}>
              Continue in Compose <Icon name="arrow-right" size={14} />
            </Link>
            {picked.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked([])}>Clear</button>}
            {full && <span className="text-[13px] text-text-subtle">Three is the most here; Compose takes up to {composeMax}.</span>}
          </div>
        </div>
      </div>

      <div className="mc-preview">
        <p className="meta mb-3">
          <span><b>{meta ? kind.label : "No blocks yet"}</b></span>
          <span>{picked.length} {picked.length === 1 ? "step" : "steps"}</span>
          <span>Preview</span>
        </p>
        <div className="mc-card" data-empty={!meta || undefined}>
          {meta ? (
            <BakCard
              key={picked.join(",")}
              meta={meta}
              state={{ phase: "idle" }}
              onExecute={() => {}}
              onRetry={() => {}}
              variant="full"
              pictureBase={CARD_PICTURES}
              preview
              inert
              creatorName="you"
            />
          ) : (
            <div className="mc-empty">
              <p className="h-item">Your card appears here</p>
              <p className="mt-1 text-[14px] text-text-muted">Add a block to see its kind, title and steps.</p>
            </div>
          )}
        </div>
        {meta && (
          <p className="mt-3 text-[13px] text-text-subtle">
            Suggested title: <span className="text-text-muted">{suggestTitle(chosen)}</span>
          </p>
        )}
      </div>
    </div>
  );
}
