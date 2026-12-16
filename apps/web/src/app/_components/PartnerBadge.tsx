import { PartnerMark, PARTNER_LABEL } from "@jebi/ui";

/** "JEBI Partner": a creator JEBI vetted itself (JEBI_VERIFIED_CREATORS). Separate from DOJANG. */
export function PartnerBadge({ compact, className }: { compact?: boolean; className?: string }) {
  return (
    <span className={`partner-badge${compact ? " partner-badge-compact" : ""}${className ? ` ${className}` : ""}`} data-testid="partner-badge" title="A creator JEBI vetted itself">
      <PartnerMark width={compact ? 14 : 18} />
      {compact ? <span><span className="sr-only">JEBI </span>Partner</span> : <span>{PARTNER_LABEL}</span>}
    </span>
  );
}
