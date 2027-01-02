/** Compose in the shape it loads in: the title, the rail slot, the recipes, the block rows, the preview. */
export default function Loading() {
  return (
    <div className="container-page page" role="status" aria-label="Loading the composer">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div className="w-full max-w-xl">
          <div className="skeleton h-9 w-80 max-w-full min-[821px]:h-12" />
          <div className="mt-3 flex h-[77px] flex-col gap-2 min-[821px]:h-[54px]">
            <div className="skeleton h-5 w-full" />
            <div className="skeleton h-5 w-4/5" />
          </div>
        </div>
        <div className="skeleton h-11 w-[297px] max-w-full" style={{ borderRadius: 12 }} />
      </div>
      <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-16">
        <div className="min-w-0">
          <div className="skeleton mb-3 h-[18px] w-16" />
          <div className="flex items-center gap-3">
            <div className="skeleton h-8 w-8 flex-none" style={{ borderRadius: "50%" }} />
            <div className="skeleton h-14 flex-1" style={{ borderRadius: 14 }} />
          </div>
          <div className="mt-5 flex items-center justify-between pl-11">
            <div className="skeleton h-4 w-16" />
            <div className="skeleton h-12 w-52" style={{ borderRadius: 12 }} />
          </div>
          <div className="skeleton mb-3 mt-12 h-[18px] w-28" />
          <div className="grid gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => <div key={i} className="skeleton h-[78px]" style={{ borderRadius: 20, "--i": i } as React.CSSProperties} />)}
          </div>
          <div className="skeleton mb-3 mt-12 h-[18px] w-12" />
          <div className="flex flex-wrap gap-3">
            <div className="skeleton h-12 min-w-[220px] flex-1" style={{ borderRadius: 12 }} />
            <div className="skeleton h-12 w-[180px]" style={{ borderRadius: 12 }} />
          </div>
          <div className="mt-3 flex gap-1.5 overflow-hidden p-0.5">
            {[60, 73, 70, 88, 56, 84, 90].map((w, i) => <div key={i} className="skeleton h-8 flex-none" style={{ width: w, borderRadius: 999, "--i": i } as React.CSSProperties} />)}
          </div>
          <div className="skeleton mt-4 h-[18px] w-24" />
          <div className="row-list mt-1">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex h-[68px] items-center justify-between gap-4" style={{ "--i": i } as React.CSSProperties}>
                <div className="flex min-w-0 flex-1 flex-col gap-1.5"><div className="skeleton h-4 w-40 max-w-full" /><div className="skeleton h-3 w-full max-w-lg" /><div className="skeleton h-3 w-56 max-w-full" /></div>
                <div className="skeleton h-9 w-[132px] flex-none" style={{ borderRadius: 10 }} />
              </div>
            ))}
          </div>
        </div>
        <div className="min-w-0">
          <div className="skeleton mb-3 h-[18px] w-20" />
          <div className="not-yet mx-auto aspect-[4/5] max-w-[360px]" />
        </div>
      </div>
    </div>
  );
}
