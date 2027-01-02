"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useCardMeta, type CardItem } from "./data";
import { RunnableCard } from "./RunnableCard";
import { deliverSeed, reducedMotion } from "./flight";
import { CardSkeleton } from "./ui/bits";
import { Icon } from "./ui/Icon";

const REACH = 3; // cards rendered on each side of the chosen one

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.closest) return false;
  return !!el.closest('input, textarea, select, [contenteditable="true"], [role="listbox"], [role="combobox"], [role="radiogroup"], [role="tablist"], [role="menu"], dialog');
}

/** Fan geometry from design/site: 10° and 64px per step on desktop, 12° and 14px on phones. */
function place(d: number, narrow: boolean): React.CSSProperties {
  const a = Math.abs(d);
  return {
    "--r": `${d * (narrow ? 12 : 10)}deg`,
    "--x": `${d * (narrow ? 14 : 64)}px`,
    "--y": `${a ? 24 : 0}px`,
    "--b": a === 0 ? 1 : a === 1 ? 0.6 : 0.38,
    "--z": 10 - a,
  } as React.CSSProperties;
}

export interface FanPager {
  index: number;
  count: number;
  hasMore: boolean;
  loading: boolean;
  prev: () => void;
  next: () => void;
}

export function Pager({ pager, hint = true }: { pager: FanPager; hint?: boolean }) {
  return (
    <div className="pager">
      {hint && (
        <span className="hidden items-center gap-1 lg:inline-flex" aria-hidden="true" title="Arrow keys browse the cards">
          <span className="kbd">←</span><span className="kbd">→</span>
        </span>
      )}
      <span aria-live="polite">
        <span className="sr-only">Card </span>{pager.loading ? "– / –" : `${pager.count ? pager.index + 1 : 0} / ${pager.count}${pager.hasMore ? "+" : ""}`}
      </span>
      <button type="button" className="btn btn-icon" onClick={pager.prev} disabled={pager.loading || pager.index <= 0} aria-label="Previous card"><Icon name="arrow-left" /></button>
      <button type="button" className="btn btn-icon" onClick={pager.next} disabled={pager.loading || pager.index >= pager.count - 1} aria-label="Next card"><Icon name="arrow-right" /></button>
    </div>
  );
}

/**
 * The card fan: cards are dealt from one pile into a fan; the chosen card stands straight and
 * lit and is the real, executable card. Arrow keys, click, horizontal swipe or trackpad scroll
 * change it. A swipe never presses a button.
 */
export function CardFan({
  items, loading = false, error, onRetry, hasMore = false, loadMore, onSelect, before, swallow = false, initialIndex, emptyAction = true, empty,
}: {
  items: CardItem[];
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  hasMore?: boolean;
  loadMore?: () => void;
  onSelect?: (item: CardItem | undefined, index: number) => void;
  /** Rendered above the fan with the pager, e.g. the hero's button row. */
  before?: (pager: FanPager) => React.ReactNode;
  /** Play the swallow delivery once after the deal (landing hero only). */
  swallow?: boolean;
  initialIndex?: number;
  emptyAction?: boolean;
  /** Shown instead of the default "No cards yet" panel, e.g. when a search matched nothing. */
  empty?: React.ReactNode;
}) {
  const count = loading ? 5 : items.length;
  const [sel, setSel] = useState(initialIndex ?? 2);
  const index = Math.max(0, Math.min(count - 1, sel));
  const [pile, setPile] = useState(true);
  const [dealt, setDealt] = useState(false);
  const [delivered, setDelivered] = useState(!swallow);
  const [narrow, setNarrow] = useState(false);
  const [height, setHeight] = useState(500);
  const fanRef = useRef<HTMLDivElement>(null);
  const swiped = useRef(false);

  const pick = useCallback((i: number) => setSel(Math.max(0, Math.min(count - 1, i))), [count]);

  useLayoutEffect(() => {
    const mq = window.matchMedia("(max-width: 820px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // One entrance: the pile is dealt out into the fan.
  useEffect(() => {
    const still = reducedMotion();
    const t1 = window.setTimeout(() => setPile(false), still ? 0 : 150);
    const t2 = window.setTimeout(() => setDealt(true), still ? 0 : 950);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  // The swallow sets the seed on the chosen card, once, after the deal and once the card is there.
  const hasItems = items.length > 0;
  useEffect(() => {
    if (delivered || !dealt || loading) return;
    let live = true;
    let tries = 0;
    const done = () => live && setDelivered(true);
    const timer = window.setInterval(() => {
      tries += 1;
      const fan = fanRef.current;
      const card = fan?.querySelector<HTMLElement>('.fan-card[data-selected="true"] .jebi-bak');
      const host = fan?.closest<HTMLElement>(".hero") ?? fan;
      // No cards, a card that never arrived, or an unverified card: do not hold the lamp.
      if (!hasItems || !host || tries > 20 || card?.classList.contains("jebi-bak--warn")) {
        window.clearInterval(timer);
        done();
      } else if (card) {
        window.clearInterval(timer);
        void deliverSeed(host, card.querySelector(".jebi-bak__lamp"), done);
      }
    }, 120);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [delivered, dealt, loading, hasItems]);

  useEffect(() => {
    if (!loading) onSelect?.(items[index], index);
    if (!loading && hasMore && loadMore && index >= items.length - 3) loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, items.length, loading]);

  // Keyboard, trackpad and swipe.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight") pick(index + 1);
      else if (e.key === "ArrowLeft") pick(index - 1);
    };
    window.addEventListener("keydown", onKey);
    const fan = fanRef.current;
    let wheel = 0;
    let last = 0;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) < Math.abs(e.deltaY)) return;
      e.preventDefault();
      wheel += e.deltaX;
      const now = Date.now();
      if (Math.abs(wheel) > 60 && now - last > 180) {
        pick(index + Math.sign(wheel));
        wheel = 0;
        last = now;
      }
    };
    fan?.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKey);
      fan?.removeEventListener("wheel", onWheel);
    };
  }, [index, pick]);

  const start = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const up = (e: PointerEvent) => {
      const s = start.current;
      start.current = null;
      if (!s) return;
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
        swiped.current = true; // the click that follows this release is not a press
        window.setTimeout(() => (swiped.current = false), 80);
        pick(index + (dx < 0 ? 1 : -1));
      }
    };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [index, pick]);

  // The chosen card can grow (inputs, guidance); the fan grows with it instead of overlapping what follows.
  useEffect(() => {
    const fan = fanRef.current;
    const el = fan?.querySelector<HTMLElement>('.fan-card[data-selected="true"]');
    if (!el) return;
    const measure = () => setHeight(Math.max(500, el.offsetHeight + 28));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [index, loading, items.length]);

  const pager: FanPager = { index, count: error ? 0 : count, hasMore, loading, prev: () => pick(index - 1), next: () => pick(index + 1) };
  const from = Math.max(0, index - REACH);
  const to = Math.min(count - 1, index + REACH);
  const slots = [];
  for (let i = from; i <= to; i++) slots.push(i);

  return (
    <>
      {before?.(pager)}
      {error ? (
        <div className="fan grid place-items-center px-5" style={{ height: 320 }}>
          <div className="callout callout-danger max-w-md items-center" role="alert">
            <Icon name="alert" />
            <span className="flex-1">Cards could not be loaded.</span>
            {onRetry && <button type="button" className="btn btn-quiet btn-sm" onClick={onRetry}>Retry</button>}
          </div>
        </div>
      ) : !loading && items.length === 0 ? (
        <div className="fan grid place-items-center px-5" style={{ height: 320 }}>
          {empty ?? <div className="panel panel-pad flex max-w-sm flex-col items-start gap-3">
            <p className="h-item">No cards yet</p>
            <p className="text-[15px] text-text-muted">Compose the first one from verified blocks. It takes about a minute.</p>
            {emptyAction && <Link href="/compose" className="btn btn-light btn-sm">Compose a card</Link>}
          </div>}
        </div>
      ) : (
        <div
          ref={fanRef}
          className="fan"
          data-pile={pile}
          style={{ height }}
          role="group"
          aria-roledescription="carousel"
          aria-label="Cards"
          onPointerDown={(e) => {
            if (isTyping(e.target)) return;
            start.current = { x: e.clientX, y: e.clientY };
          }}
          onClickCapture={(e) => {
            if (swiped.current) {
              e.preventDefault();
              e.stopPropagation();
              swiped.current = false;
            }
          }}
        >
          {slots.map((i) => {
            const d = i - index;
            const chosen = d === 0;
            const item = items[i];
            return (
              <div
                key={loading ? `skel-${i}` : item.shortId}
                className="fan-card"
                role="group"
                aria-roledescription="card"
                aria-label={loading ? "Loading card" : `${i + 1} of ${count}: ${item.title}`}
                data-selected={chosen}
                aria-current={chosen ? "true" : undefined}
                tabIndex={chosen ? -1 : 0}
                style={{ ...place(d, narrow), transitionDelay: pile || dealt ? undefined : `${(i - from) * 50}ms` }}
                onClick={() => !chosen && pick(i)}
                onFocus={(e) => !chosen && e.target === e.currentTarget && pick(i)}
                onKeyDown={(e) => {
                  if (!chosen && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    pick(i);
                  }
                }}
              >
                {loading ? <CardSkeleton index={i - from} /> : <FanCard item={item} index={i - from} chosen={chosen} delivered={chosen && swallow ? delivered : undefined} />}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

function FanCard({ item, index, chosen, delivered }: { item: CardItem; index: number; chosen: boolean; delivered?: boolean }) {
  const meta = useCardMeta(item.shortId);
  if (meta.isLoading) return <CardSkeleton label={`Loading ${item.title}`} index={index} />;
  if (meta.isError || !meta.data) {
    return (
      <div className="card-skel" role="alert">
        <div className="body" style={{ minHeight: 280, justifyContent: "center" }}>
          <p className="h-item">{item.title}</p>
          <p className="text-[14px] text-text-muted">This card could not be loaded.</p>
          <button type="button" className="btn btn-quiet btn-sm self-start" onClick={() => meta.refetch()}>Retry</button>
        </div>
      </div>
    );
  }
  return (
    <div inert={!chosen}>
      <RunnableCard meta={meta.data} inert={!chosen} delivered={delivered} />
    </div>
  );
}
