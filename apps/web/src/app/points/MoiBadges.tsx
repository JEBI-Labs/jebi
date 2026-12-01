import { BADGE_LABELS, type MoiBadge } from "./reward-types";

export function MoiBadges({ badges, className = "" }: { badges?: MoiBadge[]; className?: string }) {
  if (!badges?.length) return null;
  return (
    <ul className={`flex flex-wrap gap-1.5 ${className}`} aria-label="MOI badges">
      {badges.map((badge) => <li key={badge} className="moi-badge">{BADGE_LABELS[badge]}</li>)}
    </ul>
  );
}
