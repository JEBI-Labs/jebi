"use client";

/** Retry for a failed query: busy while it asks again, so a second failure does not look like a dead button. */
export function RetryButton({ query, label = "Retry", className = "" }: {
  query: { isFetching: boolean; refetch: () => unknown };
  label?: string;
  className?: string;
}) {
  return (
    <button type="button" className={`btn btn-quiet btn-sm ${className}`} aria-busy={query.isFetching} onClick={() => { if (!query.isFetching) void query.refetch(); }}>
      {query.isFetching && <span className="spinner" aria-hidden="true" />}
      {label}
    </button>
  );
}
