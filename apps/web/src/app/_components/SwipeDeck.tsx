"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useCardMeta, type CardItem } from "./data";
import { RunnableCard } from "./RunnableCard";
import { along, deliverSeed, makeBird, reducedMotion, slowFactor } from "./flight";
import { CardSkeleton } from "./ui/bits";
import { Icon } from "./ui/Icon";

/**
 * Browsing cards on a phone (design/mobile, and the "loose pile" of design/card-variations).
 * One card is in front; the cards not yet swiped sit behind it slightly askew. When the front
 * card leaves, the pile settles: each back card eases one place forward and a new one slides in. Swipe left: the card folds into its tag, which flies off as the swallow, and a
 * swallow sets the seed on the next card. Swipe right: the swallow brings the last card back.
 * A swipe only ever changes the card; running one is an explicit tap on its action.
 */
export function SwipeDeck({
  items, loading = false, error, onRetry, hasMore = false, loadMore, searching = false, onClear, embedded = false,
}: {
  items: CardItem[];
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  hasMore?: boolean;
  loadMore?: () => void;
  searching?: boolean;
  /** Clears the search and filters; offered when nothing matches. */
  onClear?: () => void;
  /** Inside a page section (the landing hero on phones) rather than filling the screen. */
  embedded?: boolean;
}) {
  const [idx, setIdx] = useState(0);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [arriving, setArriving] = useState<string | null>(null);
  const [lit, setLit] = useState<Set<string>>(() => new Set());
  const deckRef = useRef<HTMLDivElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; dx: number; id: number } | null>(null);
  const moved = useRef(false);
  const index = Math.min(idx, Math.max(0, items.length - 1));
  const current = items[index];

  const ms = (n: number) => (reducedMotion() ? 0 : n * slowFactor());
  const light = useCallback((id: string) => setLit((s) => (s.has(id) ? s : new Set(s).add(id))), []);
  const topEl = () => stackRef.current?.querySelector<HTMLElement>('.deck-card[data-pos="0"]') ?? null;
  const centre = () => {
    const s = stackRef.current!.getBoundingClientRect();
    const a = deckRef.current!.getBoundingClientRect();
    return [s.left - a.left + s.width / 2, s.top - a.top + (s.height - 48) / 2, a.width] as const;
  };

  // A card is "delivered" when its lamp lights: the swallow sets the seed on it.
  const deliver = useCallback((id: string) => {
    if (lit.has(id)) return;
    window.setTimeout(() => {
      const card = topEl()?.querySelector<HTMLElement>(".jebi-bak");
      const deck = deckRef.current;
      if (!deck || !card || card.classList.contains("jebi-bak--warn")) return light(id);
      void deliverSeed(deck, card.querySelector(".jebi-bak__lamp"), () => light(id));
    }, ms(180));
  }, [lit, light]);

  // First card: deliver once it has loaded.
  const first = useRef(false);
  useEffect(() => {
    if (first.current || !current) return;
    const t = window.setInterval(() => {
      if (topEl()?.querySelector(".jebi-bak")) {
        window.clearInterval(t);
        if (!first.current) {
          first.current = true;
          deliver(current.shortId);
        }
      }
    }, 120);
    return () => window.clearInterval(t);
  }, [current, deliver]);

  useEffect(() => {
    if (hasMore && loadMore && index >= items.length - 3) loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, items.length, hasMore]);

  const settle = () => {
    const el = topEl();
    if (el) {
      el.removeAttribute("data-drag");
      el.style.transform = "";
    }
  };

  const next = useCallback(() => {
    if (index >= items.length - 1) return settle();
    const card = items[index];
    const el = topEl();
    if (el) {
      el.removeAttribute("data-drag");
      el.style.transform = "";
    }
    setLeaving(card.shortId); // the card folds into its tag…
    setIdx(index + 1); // …while the next one is already usable
    window.setTimeout(() => setLeaving((l) => (l === card.shortId ? null : l)), ms(320));
    if (!reducedMotion() && deckRef.current) {
      const [cx, cy, W] = centre();
      const b = makeBird(deckRef.current, 96, lit.has(card.shortId) ? "#F0AE3C" : "transparent");
      b.animate([{ scale: 2.4 }, { scale: 1 }], { duration: ms(260), easing: "cubic-bezier(.22,1,.36,1)" });
      void along(b, `M ${cx} ${cy} C ${cx + 60} ${cy - 160}, ${W * 0.8} ${cy - 260}, ${W + 120} ${cy - 420}`, 700, 0.9, 1).then(() => b.remove()); // …and flies off, tail last
    }
    deliver(items[index + 1].shortId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, items, lit, deliver]);

  const prev = useCallback(() => {
    if (index === 0) return settle();
    settle();
    const card = items[index - 1];
    if (reducedMotion() || !deckRef.current) {
      setIdx(index - 1);
      return;
    }
    setArriving(card.shortId);
    setIdx(index - 1);
    const [cx, cy] = centre();
    const b = makeBird(deckRef.current, 96, lit.has(card.shortId) ? "#F0AE3C" : "transparent"); // the swallow brings the card back
    void along(b, `M ${-80} ${cy - 300} C ${centre()[2] * 0.2} ${cy - 260}, ${cx - 80} ${cy - 120}, ${cx} ${cy}`, 420).then(() => {
      void b.animate([{ opacity: 1, scale: 1 }, { opacity: 0, scale: 2.4 }], { duration: ms(220), fill: "forwards" }).finished.then(() => b.remove());
    });
    window.setTimeout(() => setArriving(null), ms(220));
    light(card.shortId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, items, lit, light]);

  // Drag follows the finger with a slight tilt; release past 70px commits.
  const onDown = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea")) return;
    drag.current = { x: e.clientX, y: e.clientY, dx: 0, id: e.pointerId };
    moved.current = false;
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x;
      if (Math.abs(e.clientY - d.y) > Math.abs(dx) + 12) return;
      d.dx = dx;
      if (Math.abs(dx) > 8) moved.current = true;
      const el = topEl();
      if (el && moved.current) {
        el.setAttribute("data-drag", "true");
        el.style.transform = `translateX(${dx}px) rotate(${dx / 28}deg) scale(${1 - Math.min(Math.abs(dx), 160) / 1400})`;
      }
    };
    const end = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      drag.current = null;
      if (moved.current) window.setTimeout(() => (moved.current = false), 80);
      if (d.dx < -70) next();
      else if (d.dx > 70) prev();
      else settle();
    };
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('input, textarea, [role="tablist"], [role="listbox"], [role="combobox"], dialog')) return;
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", key);
    };
  }, [next, prev]);

  const visible: { item: CardItem; pos: number; morph: boolean }[] = [];
  if (!loading) {
    for (let d = 3; d >= 0; d--) {
      const item = items[index + d];
      if (item) visible.push({ item, pos: d, morph: d === 0 && arriving === item.shortId });
    }
    const gone = leaving ? items.find((c) => c.shortId === leaving) : undefined;
    if (gone && !visible.some((v) => v.item.shortId === gone.shortId)) visible.push({ item: gone, pos: -1, morph: true });
  }

  return (
    <div className="deck" ref={deckRef} data-testid="deck" data-embedded={embedded || undefined}>
      <div
        className="deck-stack"
        ref={stackRef}
        onPointerDown={onDown}
        onClickCapture={(e) => {
          if (moved.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onDragStart={(e) => e.preventDefault()}
        role="group"
        aria-roledescription="carousel"
        aria-label="Cards"
      >
        {loading ? (
          <>
            <div className="deck-card" data-pos="3"><CardSkeleton fill index={3} /></div>
            <div className="deck-card" data-pos="2"><CardSkeleton fill index={2} /></div>
            <div className="deck-card" data-pos="1"><CardSkeleton fill index={1} /></div>
            <div className="deck-card" data-pos="0"><CardSkeleton fill /></div>
          </>
        ) : error ? (
          <div className="deck-card grid place-items-center">
            <div className="callout callout-danger items-center" role="alert">
              <Icon name="alert" />
              <span className="flex-1">Cards could not be loaded.</span>
              {onRetry && <button type="button" className="btn btn-quiet btn-sm" onClick={onRetry}>Retry</button>}
            </div>
          </div>
        ) : items.length === 0 ? (
          <div className="deck-card grid place-items-center">
            <div className="panel panel-pad flex flex-col items-start gap-3">
              <p className="h-item">{searching ? "No cards match" : "No cards yet"}</p>
              <p className="text-[15px] text-text-muted">{searching ? "Try another tab or a broader search, or make the card you were looking for." : "Compose the first one from verified blocks."}</p>
              <div className="flex gap-2">
                <Link href="/compose" className="btn btn-light btn-sm">Compose a card</Link>
                {searching && onClear && <button type="button" className="btn btn-quiet btn-sm" onClick={onClear}>Clear filters</button>}
              </div>
            </div>
          </div>
        ) : (
          visible.map(({ item, pos, morph }) => (
            <div
              key={item.shortId}
              className="deck-card"
              data-pos={pos}
              data-morph={morph || undefined}
              inert={pos !== 0}
              aria-roledescription="card"
              aria-label={`${items.indexOf(item) + 1} of ${items.length}: ${item.title}`}
            >
              <DeckCard item={item} top={pos === 0} delivered={lit.has(item.shortId)} />
            </div>
          ))
        )}
      </div>
      {/* The swipe's two directions as buttons too: for one tap, a switch or a screen reader. */}
      <div className="deck-foot" data-idle={loading || !items.length || undefined}>
        <button type="button" className="btn btn-ghost btn-icon" onClick={prev} disabled={loading || index === 0} aria-label="Previous card"><Icon name="arrow-left" /></button>
        <div className="deck-count" aria-hidden="true" data-testid="deck-count">
          {items.length ? `${index + 1} / ${items.length}${hasMore ? "+" : ""}` : "0 / 0"}
          <i style={{ "--p": `${items.length ? Math.max(8, ((index + 1) / items.length) * 100) : 0}%` } as React.CSSProperties} />
        </div>
        <button type="button" className="btn btn-ghost btn-icon" onClick={next} disabled={loading || index >= items.length - 1} aria-label="Next card"><Icon name="arrow-right" /></button>
      </div>
      <p className="sr-only" aria-live="polite">{current ? `Card ${index + 1} of ${items.length}: ${current.title}` : ""}</p>
    </div>
  );
}

function DeckCard({ item, top, delivered }: { item: CardItem; top: boolean; delivered: boolean }) {
  const meta = useCardMeta(item.shortId);
  if (meta.isLoading) return <CardSkeleton fill label={`Loading ${item.title}`} />;
  if (meta.isError || !meta.data) {
    return (
      <div className="card-skel fill" role="alert">
        <div className="body" style={{ flex: 1, justifyContent: "center" }}>
          <p className="h-item">{item.title}</p>
          <p className="text-[14px] text-text-muted">This card could not be loaded.</p>
          <button type="button" className="btn btn-quiet btn-sm self-start" onClick={() => meta.refetch()}>Retry</button>
        </div>
      </div>
    );
  }
  return <RunnableCard meta={meta.data} fill inert={!top} delivered={delivered} />;
}
