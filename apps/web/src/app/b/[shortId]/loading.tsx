import { CardSkeleton } from "../../_components/ui/bits";

/** The card page in the shape it loads in: the card, then its title and detail rows. */
export default function Loading() {
  return (
    <div className="container-page page" role="status" aria-label="Loading the card">
      <div className="skeleton mb-8 h-4 w-40" />
      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:gap-16">
        <div className="mx-auto w-full max-w-[420px]"><CardSkeleton /></div>
        <div className="flex flex-col gap-4">
          <div className="skeleton h-12 w-4/5" />
          <div className="skeleton h-5 w-full max-w-xl" />
          <div className="row-list mt-6 max-w-2xl">
            {[0, 1, 2, 3].map((i) => <div key={i} className="flex justify-between py-3"><div className="skeleton h-4 w-20" /><div className="skeleton h-4 w-40" /></div>)}
          </div>
        </div>
      </div>
    </div>
  );
}
