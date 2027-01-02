"use client";

import Link from "next/link";
import { useEffect, useTransition } from "react";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const [trying, startTrying] = useTransition();
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="container-page page flex flex-1 flex-col items-start justify-center gap-5" role="alert">
      <p className="step-num">Error</p>
      <h1 className="h-page">This page did not load</h1>
      <p className="lede">Something failed on our side. Nothing was signed and no funds moved. Try again in a moment.</p>
      {error.digest && <p className="meta"><span>Reference <span className="num">{error.digest}</span></span></p>}
      <div className="mt-2 flex flex-wrap gap-3">
        <button type="button" className="btn btn-light" disabled={trying} aria-busy={trying || undefined} onClick={() => startTrying(() => retry())}>
          {trying && <span className="spinner" aria-hidden="true" />}
          {trying ? "Trying…" : "Try again"}
        </button>
        <Link className="btn btn-quiet" href="/">Back to JEBI</Link>
      </div>
    </div>
  );
}
