"use client";

import { formatAmount, type AssetAmount } from "../../_lib/stats-client";

export interface Tile { label: string; value: React.ReactNode; sub?: string }

/** A row of headline figures: the value in mono, its label and one plain line of context. */
export function StatTiles({ items, className = "" }: { items: Tile[]; className?: string }) {
  return (
    <ul className={`stat-grid ${className}`}>
      {items.map((t, i) => (
        <li key={t.label} className="stat" style={{ "--i": i } as React.CSSProperties}>
          <span className="label block">{t.label}</span>
          <span className="stat-fig num block" data-testid={`stat-${t.label.toLowerCase().replace(/\W+/g, "-")}`}>{t.value}</span>
          {t.sub && <span className="mt-1 block text-[13px] text-text-subtle">{t.sub}</span>}
        </li>
      ))}
    </ul>
  );
}

export function TotalsSkeleton() {
  return (
    <ul className="stat-grid" role="status" aria-label="Loading totals">
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="stat"><div className="flex h-[18px] items-center"><div className="skeleton h-3 w-20" /></div><div className="skeleton mt-2 h-[30px] w-16 min-[821px]:h-10" /><div className="mt-1 flex h-[19.5px] items-center"><div className="skeleton h-3 w-28" /></div></li>
      ))}
    </ul>
  );
}

/**
 * Amounts per asset. `field` picks one column (compact, one line per asset); without it each asset
 * gets the amount spent, the commission and the creators' share.
 */
export function AmountList({ amounts, field, compact, empty = "None", className = "" }: {
  amounts: AssetAmount[]; field?: "spent" | "commission" | "creatorShare"; compact?: boolean; empty?: string; className?: string;
}) {
  if (!amounts.length) return <span className={`text-text-subtle ${className}`}>{empty}</span>;
  if (field) {
    return (
      <span className={`flex flex-col ${compact ? "gap-0.5" : "gap-1"} ${className}`}>
        {amounts.map((a) => (
          <span key={a.asset} className="num whitespace-nowrap" title={`${a[field]} raw units`}>
            {formatAmount(a[field], a.decimals)} <span className="text-text-subtle">{a.symbol}</span>
          </span>
        ))}
      </span>
    );
  }
  return (
    <div className={className}>
      {/* Phones: one block per asset; wider: a table. */}
      <dl className="amt-stack">
        {amounts.map((a) => (
          <div key={a.asset} className="amt-stack-item">
            <dt className="h-item text-[15px]">{a.symbol}</dt>
            <dd className="mt-2 grid grid-cols-3 gap-3 text-[13px]">
              <span><span className="label block">Routed</span><span className="num text-text">{formatAmount(a.spent, a.decimals)}</span></span>
              <span><span className="label block">Commission</span><span className="num text-text-muted">{formatAmount(a.commission, a.decimals)}</span></span>
              <span><span className="label block">Creators</span><span className="num text-text-muted">{formatAmount(a.creatorShare, a.decimals)}</span></span>
            </dd>
          </div>
        ))}
      </dl>
      <table className="amt-table amt-wide">
        <thead>
          <tr><th scope="col">Asset</th><th scope="col">Amount routed</th><th scope="col">Commission</th><th scope="col">Creators&apos; share</th></tr>
        </thead>
        <tbody>
          {amounts.map((a) => (
            <tr key={a.asset}>
              <th scope="row">{a.symbol}</th>
              <td className="num">{formatAmount(a.spent, a.decimals)}</td>
              <td className="num">{formatAmount(a.commission, a.decimals)}</td>
              <td className="num">{formatAmount(a.creatorShare, a.decimals)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
