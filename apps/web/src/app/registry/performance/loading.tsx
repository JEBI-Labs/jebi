import { TotalsSkeleton } from "../../_components/stats/StatBits";

/** The dashboard's shell while the page itself loads (the figures have their own skeletons). */
export default function Loading() {
  return (
    <div className="container-page page" role="status" aria-label="Loading block performance">
      <div className="skeleton h-[18px] w-40" />
      <div className="skeleton mt-6 h-9 w-72 max-w-full min-[821px]:h-12 min-[821px]:w-96" />
      <div className="skeleton mt-4 h-10 w-full max-w-[540px]" />
      <div className="mt-9 flex h-11 items-center gap-6 px-3" style={{ boxShadow: "inset 0 -1px 0 var(--line)" }}>
        <div className="skeleton h-4 w-12" /><div className="skeleton h-4 w-24" />
      </div>
      <div className="skeleton mt-8 h-9 w-72 max-w-full" />
      <div className="mt-8"><TotalsSkeleton /></div>
    </div>
  );
}
