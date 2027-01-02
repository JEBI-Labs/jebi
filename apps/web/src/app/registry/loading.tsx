/** The registry in the shape it loads in: title, tabs, how contracts get listed, then block rows. */
export default function Loading() {
  return (
    <div className="container-page page" role="status" aria-label="Loading the block registry">
      <div className="skeleton h-[18px] w-36" />
      <div className="skeleton mt-6 h-9 w-64 min-[821px]:h-12 min-[821px]:w-80" />
      <div className="skeleton mt-4 h-10 w-full max-w-[540px]" />
      <div className="mt-9 flex h-11 items-center gap-6 px-3" style={{ boxShadow: "inset 0 -1px 0 var(--line)" }}>
        <div className="skeleton h-4 w-12" /><div className="skeleton h-4 w-24" />
      </div>
      <div className="skeleton mt-10 h-[22px] w-52" />
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => <div key={i} className="skeleton h-[117px]" style={{ "--i": i, borderRadius: 20 } as React.CSSProperties} />)}
      </div>
      <div className="skeleton mt-10 h-5 w-full max-w-3xl" />
      <div className="mt-8">
        <div className="skeleton h-7 w-40" />
        <div className="row-list mt-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex min-h-[126px] justify-between gap-8 py-5" style={{ "--i": i } as React.CSSProperties}>
              <div className="flex flex-1 flex-col gap-3"><div className="skeleton h-5 w-48" /><div className="skeleton h-4 w-full max-w-xl" /><div className="skeleton h-3 w-40" /></div>
              <div className="hidden flex-col items-end gap-3 md:flex"><div className="skeleton h-4 w-28" /><div className="skeleton h-4 w-32" /></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
