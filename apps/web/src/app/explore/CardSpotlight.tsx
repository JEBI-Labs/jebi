"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { SpotlightCard } from "@/lib/moi-spotlight";
import { Icon } from "../_components/ui/Icon";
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
  if (!spotlight.data?.length) return null;

  return (
    <section className={className} aria-labelledby="card-spotlight">
      <h2 id="card-spotlight" className="h-item">This week’s card spotlight</h2>
      <ul className="spotlight-cards mt-2">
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
              <Icon name="arrow-right" size={14} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
