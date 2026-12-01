import type { IconName } from "../_components/ui/Icon";
import type { MoiBadge } from "./reward-types";

type BadgeTheme = { icon: IconName; ink: string; rim: string; fill: string };

export const BADGE_THEME: Record<MoiBadge, BadgeTheme> = {
  firstFlight: { icon: "arrow-up", ink: "#eee5d0", rim: "#655944", fill: "#262119" },
  cardMaker: { icon: "cards", ink: "#f0bf72", rim: "#755431", fill: "#2b2217" },
  top100: { icon: "check", ink: "#f8dc9d", rim: "#95723a", fill: "#332717" },
  top10: { icon: "arrow-up", ink: "#ffce6a", rim: "#b78331", fill: "#392816" },
  rankedSbt: { icon: "seed", ink: "#ffce6a", rim: "#a87733", fill: "#322414" },
  drawSbt: { icon: "plus", ink: "#eadcc2", rim: "#81745f", fill: "#28241d" },
  communityPick: { icon: "cards", ink: "#f8dc9d", rim: "#8e6d3b", fill: "#302519" },
};
