"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Icon } from "../../_components/ui/Icon";

/** The card could not be loaded (database or network trouble), inside the card page's chrome. */
export default function CardError({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  useEffect(() => {
    console.warn("card page failed", error.digest ?? error.message);
  }, [error]);
  return (
    <div className="cp-stage">
      <div className="cp-card">
        <div className="cp-empty" role="alert" data-testid="card-error">
          <span className="cp-empty-icon"><Icon name="alert" size={20} /></span>
          <h1 className="cp-empty-title">This card did not load</h1>
          <p className="cp-empty-body">Something went wrong on our side. Nothing was sent from your wallet. Try again in a moment.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <button type="button" className="btn btn-light btn-sm" onClick={() => unstable_retry()}><Icon name="refresh" size={14} /> Try again</button>
            <Link className="btn btn-quiet btn-sm" href="/explore">See more cards</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
