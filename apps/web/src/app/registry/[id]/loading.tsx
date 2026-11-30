/** A block page in the shape it loads in: title, figures on the left, facts on the right. */
export default function Loading() {
  return (
    <div className="container-page page" role="status" aria-label="Loading the block">
      <div className="skeleton h-3 w-56" />
      <div className="skeleton mt-6 h-12 w-72 max-w-full" />
      <div className="skeleton mt-4 h-4 w-64" />
      <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div>
          <div className="grid grid-cols-2 gap-5 md:grid-cols-4">
            {[0, 1, 2, 3].map((i) => <div key={i}><div className="skeleton h-3 w-16" /><div className="skeleton mt-3 h-9 w-14" /></div>)}
          </div>
          <div className="skeleton mt-10 h-40 w-full" />
        </div>
        <div className="flex flex-col gap-3">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-5 w-full" />)}</div>
      </div>
    </div>
  );
}
