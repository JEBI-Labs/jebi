import Image from "next/image";
import Link from "next/link";
import { blockRegistry, toBlockInfo, CHAIN_MAX_STAGES, MOI_POINTS } from "@jebi/core";
import { baseUrl, router, routerV2 } from "@/lib/server-config";
import { HeroFan } from "./_components/HeroFan";
import { Icon } from "./_components/ui/Icon";
import { HeroStage } from "./_components/landing/HeroStage";
import { LinkToCard } from "./_components/landing/LinkToCard";
import { MiniComposer } from "./_components/landing/MiniComposer";
import { EarnCalculator } from "./_components/landing/EarnCalculator";
import { LiveNumbers } from "./_components/landing/LiveNumbers";
import { BlocksMarquee } from "./_components/landing/BlocksMarquee";
import { PageFx } from "./_components/landing/PageFx";
import type { LandingBlock } from "./_components/landing/preview";
import { toComposerBlock } from "./_lib/blocks";
import { commissionInfo } from "./_lib/commission";
import { EXTENSION_ZIP } from "./_lib/site";

// Static, re-rendered at most every 10 minutes: the commission terms (JEBI_FEE_BPS and the
// router's creatorShareBps, read on chain) follow the running server without a request per visit.
export const revalidate = 600;

const SURFACES = [
  { name: "Card site", body: "Every card has its own page and runs with any browser wallet.", now: true },
  { name: "X, with the JEBI extension", body: "Card links open into the card inside the timeline.", now: true },
  { name: "GIWA Wallet", body: "Cards render natively, with nothing to install.", now: false },
  { name: "Messengers", body: "Telegram and other chats show the same card.", now: false },
  { name: "Embeds", body: "Drop a card into any website or app.", now: false },
] as const;

/** The blocks the "A link becomes a card" preview chains: mint, wrap, tip. */
const DEMO = ["jebi.nft.mint", "giwa.weth.wrap", "jebi.eth.transfer"];

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "jebi.app";
  }
}

export default async function Home() {
  const blocks: LandingBlock[] = blockRegistry.blocks.map((b) => {
    const info = toComposerBlock(toBlockInfo(b), router, routerV2);
    return {
      id: b.id, name: b.name, label: b.label, description: b.description, category: b.category, chainId: b.chainId,
      routed: info.routed, project: { id: b.project.id, name: b.project.name, verified: b.project.verified },
    };
  });
  const demo = DEMO.map((id) => blocks.find((b) => b.id === id)).filter((b): b is LandingBlock => !!b);
  const commission = await commissionInfo();

  return (
    <>
      <PageFx />
      <HeroStage>
        <div className="hero-scene">
          <Image src="/img/hero.jpg" alt="" fill preload sizes="100vw" quality={75} />
        </div>
        <div className="hero-copy">
          <span className="live hero-in" style={{ "--i": 0 } as React.CSSProperties}><span className="seed-dot" aria-hidden="true" />Live on GIWA Sepolia</span>
          <h1 className="h-display">
            <span className="hl-line"><span style={{ "--i": 1 } as React.CSSProperties}>Any GIWA transaction,</span></span>{" "}
            <span className="hl-line"><span style={{ "--i": 2 } as React.CSSProperties}>one shareable card</span></span>
          </h1>
          <p className="lede hero-in" style={{ "--i": 3 } as React.CSSProperties}>
            A link that opens into a verified card you can run right in the feed. Anyone can compose one and
            earn when it runs.
          </p>
        </div>
        <HeroFan />
      </HeroStage>

      {demo.length === DEMO.length && (
        <section id="how" aria-labelledby="how-title" className="container-page land-section" style={{ maxWidth: 1280 }}>
          <div className="reveal land-head" data-stagger="">
            <h2 id="how-title" className="h-section">A link becomes a card</h2>
            <p className="lede mt-3">What your followers see when you share one. Let it play, or press the pill yourself.</p>
          </div>
          <div className="reveal mt-10">
            <LinkToCard blocks={demo} host={hostOf(baseUrl)} />
          </div>
        </section>
      )}

      <section id="compose" aria-labelledby="compose-title" className="container-page land-section" style={{ maxWidth: 1280 }}>
        <div className="reveal land-head" data-stagger="">
          <h2 id="compose-title" className="h-section">Compose in ten seconds</h2>
          <p className="lede mt-3">
            JEBI decides which contracts may be building blocks. It does not decide who may build. Pick up to
            three and see the card they make; publishing needs nobody&apos;s approval.
          </p>
        </div>
        <div className="reveal mt-10">
          <MiniComposer blocks={blocks} composeMax={CHAIN_MAX_STAGES} />
        </div>
      </section>

      {commission && (
        <section id="earn" aria-labelledby="earn-title" className="container-page land-section" style={{ maxWidth: 1280 }}>
          <div className="reveal land-head" data-stagger="">
            <h2 id="earn-title" className="h-section">What a creator earns</h2>
            <p className="lede mt-3">
              ETH that a card step sends through JebiRouter carries a {commission.feeBps / 100}% commission on top.
              {" "}{commission.creatorShareBps / 100}% of it goes to whoever made the card. Testnet amounts, real terms.
            </p>
          </div>
          <div className="reveal mt-10">
            <EarnCalculator feeBps={commission.feeBps} creatorShareBps={commission.creatorShareBps} />
          </div>
          <p className="reveal mt-5 text-[14px] text-text-muted">
            Plus points: <span className="num text-amber-text">+{MOI_POINTS.creatorExecute} MOI</span> every time someone
            else runs your card, <span className="num text-amber-text">+{MOI_POINTS.cardCreate} MOI</span> on its first run.
          </p>
        </section>
      )}

      <section id="registry" aria-labelledby="registry-title" className="land-section">
        <div className="container-page" style={{ maxWidth: 1280 }}>
          <div className="reveal grid gap-8 md:grid-cols-[1fr_auto] md:items-end" data-stagger="">
            <div>
              <h2 id="registry-title" className="h-section">Verified parts, open assembly</h2>
              <p className="lede mt-3">
                Only registered contracts can be building blocks, and every card carries its Dojang seal. These
                figures are read live from the public API.
              </p>
            </div>
            <Link href="/registry" className="btn btn-quiet btn-sm justify-self-start">Browse the registry</Link>
          </div>
          <div className="mt-10">
            <LiveNumbers />
          </div>
          <h3 className="label reveal mb-4 mt-14">Blocks you can compose with today</h3>
        </div>
        <BlocksMarquee blocks={blocks} />
        <p className="container-page mt-4 text-[13px] text-text-subtle" style={{ maxWidth: 1280 }}>
          Public testnet contracts on GIWA Sepolia and Ethereum Sepolia. A block in the registry is not a partnership.
        </p>
      </section>

      <section id="surfaces" aria-labelledby="surfaces-title" className="container-page land-section" style={{ maxWidth: 1280 }}>
        <h2 id="surfaces-title" className="h-section reveal">Where cards run</h2>
        <ul className="reveal mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-stagger="">
          {SURFACES.map((s) => (
            <li key={s.name} className={`flex flex-col p-5 ${s.now ? "panel spot" : "not-yet"}`}>
              <span className={`flex items-center gap-2 text-[13px] ${s.now ? "text-text-muted" : "text-text-subtle"}`}>
                {s.now && <span className="seed-dot" aria-hidden="true" />}
                {s.now ? "Available now" : "Not yet"}
              </span>
              <h3 className="h-item mt-4">{s.name}</h3>
              <p className="mt-1 text-[14px] leading-5 text-text-muted">{s.body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="cta" className="container-page reveal pb-24 pt-12 md:pb-32 md:pt-16" style={{ maxWidth: 1280 }}>
        <div id="cta-panel" className="panel spot cta-panel flex flex-col items-start gap-8 p-8 md:flex-row md:items-center md:justify-between md:p-12">
          <div>
            <h2 id="cta" className="h-section">Make a card your followers can run</h2>
            <p className="mt-3 max-w-xl text-text-muted">
              Compose it from verified blocks, share the link, and earn when it runs. On X, the JEBI extension opens
              card links into the card.
            </p>
          </div>
          <div className="flex w-full flex-wrap gap-3 md:w-auto md:justify-end">
            <Link href="/compose" className="btn btn-light">Compose a card</Link>
            <Link href="/explore" className="btn btn-quiet">Browse cards</Link>
            <a href={EXTENSION_ZIP} download className="btn btn-ghost"><Icon name="download" size={16} /> Install the extension</a>
          </div>
        </div>
      </section>
    </>
  );
}
