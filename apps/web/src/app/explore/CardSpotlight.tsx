"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { SpotlightCard } from "@/lib/moi-spotlight";
import { MoiBadgeTag } from "../points/MoiBadges";
import { COMMUNITY_PICK_USERS } from "../points/reward-types";

export function CardSpotlight({ className }: { className?: string }) {
  const spotlight = useQuery({
    queryKey: ["points", "spotlight"],
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/points/rewards/spotlight", { signal });
      if (!res.ok) throw new Error("Card spotlight is unavailable");
      return (await res.json() as { cards: SpotlightCard[] }).cards;
    },
    staleTime: 60_000,
  });
  // Keeps its place while loading, so the cards below do not jump when it arrives.
  if (spotlight.isPending) {
    return (
      <div className={className} role="status" aria-label="Loading the card spotlight">
        <div className="flex h-6 items-center"><div className="skeleton h-4 w-48" /></div>
        <div className="spotlight-cards mt-2">
          {[0, 1, 2].map((i) => <div key={i} className="skeleton spotlight-skel" style={{ "--i": i } as React.CSSProperties} />)}
        </div>
      </div>
    );
  }
  if (!spotlight.data?.length) return null;

  return (
    <section className={className} aria-labelledby="card-spotlight">
      <h2 id="card-spotlight" className="h-item">This week’s card spotlight</h2>
      <ul className="spotlight-cards stagger mt-2">
        {spotlight.data.map((card) => (
          <li key={card.shortId} className="min-w-0">
            <Link href={`/b/${card.shortId}`}>
              <div className="min-w-0">
                <p className="truncate text-[14px]">{card.title}</p>
                <p className="meta">
                  {card.newUsers} new {card.newUsers === 1 ? "runner" : "runners"}
                </p>
                {card.cardUsers >= COMMUNITY_PICK_USERS && <MoiBadgeTag badge="communityPick" className="mt-2" />}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
