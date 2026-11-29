import Link from "next/link";

export default function NotFound() {
  return (
    <div className="container-page page flex flex-1 flex-col items-start justify-center gap-5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo/jebi-tag-cream.svg" alt="" width={56} height={28} style={{ opacity: 0.9 }} />
      <p className="step-num">404</p>
      <h1 className="h-page">Nothing was delivered here</h1>
      <p className="lede">The link may be mistyped, or the card was never published.</p>
      <div className="mt-2 flex flex-wrap gap-3">
        <Link className="btn btn-light" href="/explore">Browse cards</Link>
        <Link className="btn btn-quiet" href="/compose">Compose a card</Link>
      </div>
    </div>
  );
}
