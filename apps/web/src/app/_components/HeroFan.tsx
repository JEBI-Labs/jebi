"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { fetchCards } from "./data";
import { CardFan, Pager } from "./CardFan";
import { SwipeDeck } from "./SwipeDeck";
import { useIsNarrow } from "./ui/bits";

/** The landing hero's button row and the card fan, dealt from GET /api/cards?featured=1 (JEBI's own cards first). */
export function HeroFan() {
  const list = useQuery({ queryKey: ["cards", "fan"], queryFn: () => fetchCards({ limit: 12, featured: true }) });
  const narrow = useIsNarrow();
  // Phones: the loose pile, one card in front. Wider screens: the fan.
  if (narrow) {
    return (
      <>
        <div className="hero-row">
          <Link href="/explore" className="btn btn-light">Browse cards</Link>
          <Link href="/compose" className="btn btn-quiet">Compose a card</Link>
        </div>
        <div className="mt-8">
          <SwipeDeck items={list.data?.items ?? []} loading={list.isLoading} error={list.isError} onRetry={() => list.refetch()} embedded />
        </div>
      </>
    );
  }
  return (
    <CardFan
      items={list.data?.items ?? []}
      loading={list.isLoading}
      error={list.isError}
      onRetry={() => list.refetch()}
      swallow
      before={(pager) => (
        <div className="hero-row">
          <Link href="/explore" className="btn btn-light">Browse cards</Link>
          <Link href="/compose" className="btn btn-quiet">Compose a card</Link>
          <Pager pager={pager} />
        </div>
      )}
    />
  );
}
