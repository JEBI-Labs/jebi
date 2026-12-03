import Image from "next/image";
import { MOI_POINTS } from "@jebi/core";
import { TAG } from "../ui/Icon";
import { EarnTicker } from "./EarnTicker";

/** A registry block as the stills show it. */
export interface FeatureBlock { id: string; name: string; label: string; project: string; chainId: number }

const SEPOLIA = 11155111;

/** The card's tag glyph with its status lamp: amber while ready, green once executed (two lamps, cross-faded). */
function Tag({ swap }: { swap?: string }) {
  return (
    <svg className="fx-tag" viewBox="0 0 40 20" aria-hidden="true" focusable="false">
      <path d={TAG} fill="currentColor" />
      <circle className={swap ? `fx-lamp ${swap}-lamp` : "fx-lamp"} cx="7.4" cy="10" r="2.7" />
      {swap && <circle className={`fx-lamp-done ${swap}-lamp-done`} cx="7.4" cy="10" r="2.7" />}
    </svg>
  );
}

function Check({ className = "" }: { className?: string }) {
  return (
    <svg className={`fx-check ${className}`} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The Dojang seal exactly as the card draws it (packages/ui BakCard). */
function Seal({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="22" height="22" rx="3.5" fill="var(--jebi-seal)" />
      <rect x="3.6" y="3.6" width="16.8" height="16.8" rx="1.6" fill="none" stroke="var(--jebi-on-seal)" strokeWidth="1.1" />
      <path d="M7.6 9h8.4l-2.2 3 2.2 3H7.6a.8.8 0 0 1-.8-.8V9.8a.8.8 0 0 1 .8-.8Z" fill="var(--jebi-on-seal)" />
    </svg>
  );
}

/** 1: a post where the card link is typed in, the card opens under it, its button is pressed and the step is done. */
function StillPost() {
  return (
    <div className="fx-canvas fx1">
      <div className="fx1-post">
        <span className="fx1-av" />
        <div className="fx1-post-body">
          <div className="fx1-by"><b>Mina</b><span>@mina · 2m</span></div>
          <div className="fx1-text">Mint it here <span className="fx1-link">jebi.app/b/k7Qm</span></div>
        </div>
      </div>
      <div className="fx1-card">
        <Image className="fx1-ph" src="/img/cards/mint.jpg" alt="" width={736} height={547} sizes="(max-width: 960px) 45vw, 300px" />
        <span className="fx-pill"><Tag swap="fx1" />Mint</span>
        <div className="fx1-bottom">
          <div className="fx1-title">Mint GOURD NFT</div>
          <div className="fx-swap">
            <div className="fx-btn fx1-btn">
              <span>Mint NFT</span><span className="fx-cost">Free</span>
              <span className="fx-btn-lit fx1-lit"><span>Mint NFT</span><span className="fx-cost">Free</span></span>
            </div>
            <div className="fx-done fx1-done">
              <span className="fx-done-label"><Check />Executed</span>
              <span className="fx-points">+{MOI_POINTS.execute} MOI</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 2: the chain call's three steps, checked off one after another by the same button. */
function StillSteps({ steps }: { steps: FeatureBlock[] }) {
  return (
    <div className="fx-canvas fx2">
      <ol className="fx2-list">
        {steps.map((s, i) => (
          <li key={s.id} className={`fx2-row fx2-r${i + 1}`}>
            <span className="fx2-hl" />
            <span className="fx-swap fx2-dot">
              <span className="fx2-n">{i + 1}</span>
              <span className="fx2-ok"><Check /></span>
            </span>
            <span className="fx2-text">
              <span className="fx2-label">{s.label}</span>
              <span className="fx2-sub">{s.project}{s.chainId === SEPOLIA ? " · Ethereum Sepolia" : ""}</span>
            </span>
            <span className="fx-swap fx2-status">
              <span className="fx2-next">Next</span>
              <span className="fx2-donetxt"><Check />Done</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="fx-steps fx2-steps"><i><b /></i><i><b /></i><i><b /></i></div>
      <div className="fx-swap fx2-foot">
        <div className="fx-btn fx2-btn">
          <span className="fx-swap fx2-btn-label">
            <span className="fx2-l1">Run step 1</span>
            <span className="fx2-l2">Run step 2</span>
            <span className="fx2-l3">Run step 3</span>
          </span>
          <span className="fx-cost">0.01 ETH</span>
        </div>
        <div className="fx-done fx2-done"><span className="fx-done-label"><Check />3 steps done</span></div>
      </div>
    </div>
  );
}

/** 3: registry blocks come in and the Dojang seal stamps the card they make. */
function StillBlocks({ chips }: { chips: FeatureBlock[] }) {
  return (
    <div className="fx-canvas fx3">
      <ul className="fx3-chips">
        {chips.map((c, i) => (
          <li key={c.id} className={`fx3-chip fx3-c${i + 1}`}>
            <span className="fx3-name">{c.name}</span>
            <span className="fx3-proj">{c.project}</span>
          </li>
        ))}
      </ul>
      <div className="fx3-meta"><Seal className="fx3-seal-sm" /><b>Dojang verified</b><span>·</span><span>All {chips.length} blocks verified</span></div>
      <Seal className="fx3-stamp" />
    </div>
  );
}

/** 4: an example creator's ETH and MOI piling up, run after run (EarnTicker counts). */
function StillEarn({ cutMicro, points }: { cutMicro: number | null; points: number }) {
  return (
    <div className="fx-canvas fx4">
      <div className="fx4-head"><span className="fx4-tag">Example</span><span>0.01 ETH runs</span></div>
      <EarnTicker cutMicro={cutMicro} points={points} />
    </div>
  );
}

/**
 * "What a JEBI card does": four cells, each a small still of the product with a title and a line.
 * Nothing here is a control; the stills are illustrations (aria-hidden) and the text carries the
 * meaning. Their motion is CSS, started and paused by FxStage (data-fx-state).
 */
export function Features({ steps, chips, cutMicro, points }: { steps: FeatureBlock[]; chips: FeatureBlock[]; cutMicro: number | null; points: number }) {
  const cells = [
    { key: "post", title: "Runs where it is posted", body: "A card link opens into the card inside the X timeline. Nobody leaves the feed.", still: <StillPost /> },
    { key: "steps", title: "Up to three steps, one button", body: "Bridge, wrap and buy in one card. Each step is one wallet confirmation.", still: <StillSteps steps={steps} /> },
    { key: "blocks", title: "Built from verified blocks", body: "Only registered contracts can be blocks, and every card carries its seal.", still: <StillBlocks chips={chips} /> },
    {
      key: "earn", title: "Creators earn on every run",
      body: cutMicro ? "A share of each run's commission goes to whoever made the card, plus MOI points." : "Whoever made the card gets MOI points each time someone runs it.",
      still: <StillEarn cutMicro={cutMicro} points={points} />,
    },
  ];
  return (
    <section id="how" aria-labelledby="fx-title" className="container-page land-section" style={{ maxWidth: 1280 }}>
      <h2 id="fx-title" className="h-section reveal">What a JEBI card does</h2>
      <ul className="fx-grid reveal mt-8 md:mt-10" data-stagger="">
        {cells.map((c, i) => (
          <li key={c.key} className="fx-cell panel" style={{ "--fx-delay": `${i * 0.6}s` } as React.CSSProperties}>
            <div className="fx-still" data-fx="" aria-hidden="true">{c.still}</div>
            <h3 className="fx-title">{c.title}</h3>
            <p className="fx-body">{c.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
