/** The card page in the shape it loads in: the card in its slot, then the facts line. */
export default function Loading() {
  return (
    <div className="cp-stage" role="status" aria-label="Loading the card">
      <div className="cp-card">
        <div className="card-skel cp-skel">
          <div className="flex items-center justify-between">
            <div className="skeleton pill" />
          </div>
          <div className="body">
            <div className="skeleton h-7 w-4/5" />
            <div className="skeleton h-4 w-full" />
            <div className="skeleton h-4 w-3/5" />
            <div className="skeleton h-4 w-2/5" />
            <div className="skeleton run" />
          </div>
        </div>
      </div>
      <div className="cp-under">
        <div className="cp-facts"><span className="skeleton h-4 w-64 max-w-full" /></div>
      </div>
    </div>
  );
}
