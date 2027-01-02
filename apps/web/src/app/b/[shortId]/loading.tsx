/** The card page in the shape it loads in: the card in its slot, the Details row, sharing. */
export default function Loading() {
  return (
    <div className="cp-stage" role="status" aria-label="Loading the card">
      <div className="cp-card"><CardShape /></div>
      <div className="cp-under">
        <div className="skeleton h-16" style={{ borderRadius: 16 }} />
        <div className="flex justify-center gap-2">
          <div className="skeleton h-9 w-28" style={{ borderRadius: 10 }} />
          <div className="skeleton h-9 w-28" style={{ borderRadius: 10 }} />
        </div>
      </div>
    </div>
  );
}

/** The card itself: pill, title, two lines of text, the creator and block lines, the run button. */
export function CardShape() {
  return (
    <div className="card-skel cp-skel">
      <div className="flex items-center"><div className="skeleton pill" /></div>
      <div className="body">
        <div className="skeleton h-8 w-3/5" />
        <div className="skeleton h-4 w-full" />
        <div className="skeleton h-4 w-1/4" />
        <div className="skeleton h-4 w-3/4" />
        <div className="flex justify-between"><div className="skeleton h-4 w-2/5" /><div className="skeleton h-4 w-1/4" /></div>
        <div className="skeleton run" />
      </div>
    </div>
  );
}
