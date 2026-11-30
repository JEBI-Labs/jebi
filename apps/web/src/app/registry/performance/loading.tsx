/** The dashboard's shell while the page itself loads (the figures have their own skeletons). */
export default function Loading() {
  return (
    <div className="container-page page" role="status" aria-label="Loading block performance">
      <div className="skeleton h-3 w-40" />
      <div className="skeleton mt-6 h-12 w-80 max-w-full" />
      <div className="skeleton mt-4 h-5 w-96 max-w-full" />
      <div className="skeleton mt-8 h-11 w-56" />
      <div className="mt-10 grid grid-cols-2 gap-5 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i}><div className="skeleton h-3 w-20" /><div className="skeleton mt-3 h-9 w-16" /></div>)}
      </div>
    </div>
  );
}
