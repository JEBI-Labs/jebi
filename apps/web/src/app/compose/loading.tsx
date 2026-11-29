/** Compose in the shape it loads in: the rail slot, the block rows, the preview card. */
export default function Loading() {
  return (
    <div className="container-page page" role="status" aria-label="Loading the composer">
      <div className="skeleton h-12 w-80 max-w-full" />
      <div className="skeleton mt-4 h-5 w-[32rem] max-w-full" />
      <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-16">
        <div>
          <div className="skeleton h-14 w-full" style={{ borderRadius: 14 }} />
          <div className="row-list mt-12">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-start justify-between gap-4 py-4">
                <div className="flex flex-1 flex-col gap-2"><div className="skeleton h-5 w-44" /><div className="skeleton h-4 w-full max-w-lg" /><div className="skeleton h-3 w-56" /></div>
                <div className="skeleton h-9 w-20" style={{ borderRadius: 10 }} />
              </div>
            ))}
          </div>
        </div>
        <div className="card-skel mx-auto max-w-[360px]">
          <div className="skeleton pill" />
          <div className="body"><div className="skeleton h-7 w-3/5" /><div className="skeleton h-4 w-full" /><div className="skeleton h-4 w-3/5" /><div className="skeleton run" /></div>
        </div>
      </div>
    </div>
  );
}
