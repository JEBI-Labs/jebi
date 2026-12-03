import { TAG } from "../ui/Icon";

export interface Surface { name: string; body: string; now: boolean }

/** A node on the rail: the JEBI tag, exact. Done: the cream tag, its seed, and a check in its body. Not yet: the same outline, dashed and empty. */
function Node({ done }: { done: boolean }) {
  return (
    <svg className="road-node" viewBox="-1 -1 42 22" aria-hidden="true" focusable="false">
      {done ? (
        <>
          <path d={TAG} fill="var(--jebi-logo-cream)" />
          <circle cx="7.4" cy="10" r="2.7" fill="var(--jebi-logo-seed)" />
          <path className="road-tick" d="M15.5 10.4l3.4 3.3 7-7.4" fill="none" stroke="var(--jebi-logo-ink)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
        </>
      ) : (
        <path d={TAG} fill="none" stroke="var(--line-strong)" strokeWidth="1.2" strokeDasharray="2.6 2.2" />
      )}
    </svg>
  );
}

/**
 * "Where cards run", read as a roadmap: a rail runs under the five places, filled up to now; the
 * seed travels along it when the row is well inside the viewport and rests at "Now"; it plays again
 * each time the row is reached after having fully left the viewport. Places that are live
 * carry the JEBI tag with a check; the rest are dashed (in the design system, dashed means "not yet").
 * Phones scroll the row sideways with masked edges. The motion is CSS, started by FxStage.
 */
export function Roadmap({ surfaces }: { surfaces: Surface[] }) {
  const live = surfaces.filter((s) => s.now).length;
  return (
    <section id="surfaces" aria-labelledby="surfaces-title" className="container-page land-section" style={{ maxWidth: 1280 }}>
      <div className="reveal land-head">
        <h2 id="surfaces-title" className="h-section">Where cards run</h2>
        <p className="lede mt-3">{live === 2 ? "Two places today, three on the way." : `${live} of ${surfaces.length} places today.`}</p>
      </div>
      <div className="road reveal mt-8 md:mt-10" data-fx="" style={{ "--road-now": live - 0.5 } as React.CSSProperties}>
        <div className="road-track">
        <div className="road-rail" aria-hidden="true">
          <span className="road-fill" />
          <span className="road-seedtrack"><span className="road-now">Now</span><span className="seed-dot road-seed" /></span>
        </div>
        <ol className="road-list">
          {surfaces.map((s, i) => {
            const next = surfaces[i + 1];
            const seg = !next ? null : s.now && next.now ? "done" : s.now ? "now" : "todo";
            return (
            <li key={s.name} className="road-item" data-now={s.now || undefined} style={{ "--i": i } as React.CSSProperties}>
              <Node done={s.now} />
              {/* Phones: the rail runs down the side, one piece per gap between two places. */}
              {seg && (
                <span className="road-seg" data-kind={seg} aria-hidden="true">
                  {seg !== "todo" && <span className="road-seg-fill" />}
                  {seg === "now" && <span className="road-seg-track"><span className="road-now">Now</span><span className="seed-dot road-seed" /></span>}
                </span>
              )}
              <div className={`road-card ${s.now ? "panel" : "not-yet"}`}>
                <span className="road-state">{s.now ? "Available now" : "Not yet"}</span>
                <h3 className="h-item mt-3">{s.name}</h3>
                <p className="mt-1 text-[14px] leading-5 text-text-muted">{s.body}</p>
              </div>
            </li>
            );
          })}
        </ol>
        </div>
      </div>
    </section>
  );
}
