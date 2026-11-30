import Link from "next/link";

/** An unknown card id, inside the card page's own chrome. */
export default function CardNotFound() {
  return (
    <div className="cp-stage">
      <div className="cp-card">
        <div className="cp-empty" data-testid="card-not-found">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/jebi-tag-cream.svg" alt="" width={56} height={28} style={{ opacity: 0.9 }} />
          <p className="step-num mt-6">404</p>
          <h1 className="cp-empty-title">No card at this link</h1>
          <p className="cp-empty-body">The link may be mistyped or cut short, or the card was never published.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link className="btn btn-light btn-sm" href="/explore">See more cards</Link>
            <Link className="btn btn-quiet btn-sm" href="/compose">Make your own</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
