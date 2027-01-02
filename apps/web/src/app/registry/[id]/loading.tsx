import { TotalsSkeleton } from "../../_components/stats/StatBits";

/** A block page in the shape it loads in: title, figures on the left, facts on the right. */
export default function Loading() {
  return (
    <div className="container-page page" role="status" aria-label="Loading the block">
      <div className="skeleton h-[18px] w-56" />
      <div className="skeleton mt-6 h-9 w-72 max-w-full min-[821px]:h-12" />
      <div className="skeleton mt-4 h-4 w-64" />
      <div className="skeleton mt-4 h-5 w-96 max-w-full" />
      <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-16">
        <div>
          <div className="skeleton h-9 w-72 max-w-full" />
          <div className="mt-8"><TotalsSkeleton /></div>
          <div className="skeleton mt-10 h-[201px] w-full" />
        </div>
        <div>
          <div className="skeleton h-5 w-36" />
          <div className="mt-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex h-[43px] items-center gap-8" style={{ "--i": i, boxShadow: "inset 0 -1px 0 var(--line)" } as React.CSSProperties}><div className="skeleton h-4 w-24" /><div className="skeleton h-4 w-32" /></div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
