/** Registry groups in the shape they load in: a project rule, then block rows. */
export default function Loading() {
  return (
    <div className="container-page page" role="status" aria-label="Loading the block registry">
      <div className="skeleton h-12 w-72" />
      <div className="skeleton mt-4 h-5 w-96 max-w-full" />
      {[0, 1].map((g) => (
        <div key={g} className="mt-14">
          <div className="skeleton h-7 w-40" />
          <div className="row-list mt-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex justify-between gap-8 py-5">
                <div className="flex flex-1 flex-col gap-2"><div className="skeleton h-5 w-48" /><div className="skeleton h-4 w-full max-w-xl" /><div className="skeleton h-3 w-40" /></div>
                <div className="skeleton hidden h-4 w-28 md:block" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
