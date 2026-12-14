import Link from "next/link";

/** A card its creator deleted (Blink.deletedAt): the link stays, the card does not. */
export function CardDeleted() {
  return (
    <div className="cp-stage">
      <div className="cp-card">
        <div className="cp-empty" data-testid="card-deleted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/jebi-tag-cream.svg" alt="" width={56} height={28} style={{ opacity: 0.9 }} />
          <p className="step-num mt-6">Deleted</p>
          <h1 className="cp-empty-title">This card was deleted</h1>
          <p className="cp-empty-body">Its creator removed it, so it can no longer be run. Transactions made with it before stay on chain.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link className="btn btn-light btn-sm" href="/explore">See more cards</Link>
            <Link className="btn btn-quiet btn-sm" href="/compose">Make your own</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
