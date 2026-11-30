import Link from "next/link";
import type { LandingBlock } from "./preview";

/**
 * The blocks band on the home page: a slim strip fixed directly under the site header (it shares
 * the header's surface, so the two read as one bar) where the registry's blocks, grouped by project,
 * drift slowly left. Hover or keyboard focus pauses it; with reduced motion it is a plain row that
 * scrolls sideways. The second copy of the row exists only for the seamless loop and is hidden from
 * assistive tech and the tab order.
 */
export function BlocksMarquee({ blocks }: { blocks: LandingBlock[] }) {
  const groups: Array<{ id: string; name: string; blocks: LandingBlock[] }> = [];
  for (const b of blocks) {
    let g = groups.find((x) => x.id === b.project.id);
    if (!g) groups.push((g = { id: b.project.id, name: b.project.name, blocks: [] }));
    g.blocks.push(b);
  }
  const row = (copy: boolean) => (
    <ul className="mq-row" aria-hidden={copy || undefined}>
      {groups.map((g) => (
        <li key={g.id} className="mq-group">
          <span className="mq-proj">{g.name}</span>
          {g.blocks.map((b) => (
            <Link
              key={b.id}
              href={`/compose?blocks=${encodeURIComponent(b.id)}`}
              className="mq-item"
              tabIndex={copy ? -1 : undefined}
              title={b.description}
            >
              {b.name}
            </Link>
          ))}
        </li>
      ))}
    </ul>
  );
  return (
    <section className="rb" aria-labelledby="rb-title">
      <h2 id="rb-title" className="sr-only">Blocks you can compose with today</h2>
      <div className="mq">
        <div className="mq-track">
          {row(false)}
          {row(true)}
        </div>
      </div>
    </section>
  );
}
