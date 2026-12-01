import type { CSSProperties } from "react";
import { Icon } from "../_components/ui/Icon";
import { BADGE_THEME } from "./badge-theme";
import { BADGE_LABELS, type MoiBadge } from "./reward-types";

export function MoiBadgeTag({ badge, className = "" }: { badge: MoiBadge; className?: string }) {
  const { icon, ink, rim, fill } = BADGE_THEME[badge];
  const colors = { "--badge-ink": ink, "--badge-rim": rim, "--badge-fill": fill } as CSSProperties;
  return (
    <span className={`moi-badge ${className}`} style={colors}>
      <span className="moi-badge-mark"><Icon name={icon} size={12} /></span>
      {BADGE_LABELS[badge]}
    </span>
  );
}

export function MoiBadges({ badges, className = "" }: { badges?: MoiBadge[]; className?: string }) {
  if (!badges?.length) return null;
  return (
    <ul className={`flex flex-wrap gap-1.5 ${className}`} aria-label="MOI badges">
      {badges.map((badge) => <li key={badge}><MoiBadgeTag badge={badge} /></li>)}
    </ul>
  );
}
