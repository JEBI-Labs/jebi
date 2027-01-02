import { CardSkeleton } from "../_components/ui/bits";

/**
 * The cards page before the screen width and the address are known: both layouts, one shown by CSS,
 * with the parts that are always there in their places, so nothing jumps when the page takes over.
 */
export function ExploreSkeleton() {
  return (
    <>
      <div className="page max-[820px]:hidden">
        <div className="container-page">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div>
              <h1 className="h-page">Cards</h1>
              <p className="lede mt-3">Cards people composed from verified blocks. Each one runs right here with your wallet.</p>
            </div>
            <div className="skeleton h-11 w-[163px]" style={{ borderRadius: 12 }} />
          </div>
          <div className="mt-8 flex gap-3">
            <div className="skeleton h-12 flex-1" style={{ borderRadius: 12 }} />
            <div className="skeleton h-12 w-[180px]" style={{ borderRadius: 12 }} />
            <div className="skeleton h-12 w-[200px]" style={{ borderRadius: 12 }} />
          </div>
          <div className="mx-auto mt-[241px]" style={{ maxWidth: 340 }}><CardSkeleton /></div>
        </div>
      </div>
      <div className="deck-page min-[821px]:hidden">
        <div className="deck">
          <div className="deck-stack" style={{ marginTop: 193 }}>
            <div className="deck-card" data-pos="0"><CardSkeleton fill /></div>
          </div>
          <div style={{ height: 52 }} />
        </div>
      </div>
    </>
  );
}
