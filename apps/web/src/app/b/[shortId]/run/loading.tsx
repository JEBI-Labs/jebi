import { CardShape } from "../loading";

/** The signing page in the shape it loads in: one line above the card, nothing under it. */
export default function Loading() {
  return (
    <div className="cp-stage" role="status" aria-label="Loading the card">
      <div className="skeleton h-5 w-72 max-w-full" />
      <div className="cp-card"><CardShape /></div>
    </div>
  );
}
