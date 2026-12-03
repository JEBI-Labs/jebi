"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { CallGetResponse, StageSummary } from "@jebi/core";

/** One entry of GET /api/cards (mirrors CardListItem in src/lib/cards.ts). */
export interface CardItem {
  shortId: string;
  url: string;
  title: string;
  description: string;
  icon: string;
  creator: string;
  template: string;
  stages: StageSummary[];
  createdAt: string;
  executions: number;
}

export interface CardsPage {
  items: CardItem[];
  nextCursor: string | null;
}

/** `featured`: the home page hero's cards (JEBI_FEATURED_CARDS, see lib/featured.ts), one page. */
export async function fetchCards(params: { q?: string; cursor?: string | null; limit?: number; creator?: string; featured?: boolean }): Promise<CardsPage> {
  const sp = new URLSearchParams();
  if (params.featured) sp.set("featured", "1");
  if (params.q) sp.set("q", params.q);
  if (params.cursor) sp.set("cursor", params.cursor);
  if (params.creator) sp.set("creator", params.creator);
  sp.set("limit", String(params.limit ?? 20));
  const res = await fetch(`/api/cards?${sp}`);
  if (!res.ok) throw new Error("Could not load cards");
  return res.json();
}

export function useCardsInfinite(q: string, limit = 20) {
  return useInfiniteQuery({
    queryKey: ["cards", "list", q, limit],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => fetchCards({ q, cursor: pageParam, limit }),
    getNextPageParam: (last) => last.nextCursor,
  });
}

export async function fetchCardMeta(shortId: string): Promise<CallGetResponse> {
  const res = await fetch(`/api/calls/${encodeURIComponent(shortId)}`, { headers: { Accept: "application/json" } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error ?? `Could not load card (${res.status})`);
  return body as CallGetResponse;
}

export const cardMetaKey = (shortId: string) => ["cards", "meta", shortId] as const;

export function useCardMeta(shortId: string | undefined) {
  return useQuery({
    queryKey: cardMetaKey(shortId ?? ""),
    enabled: !!shortId,
    staleTime: 60_000,
    queryFn: () => fetchCardMeta(shortId!),
  });
}
