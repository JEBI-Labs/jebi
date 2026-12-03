import Image from "next/image";
import Link from "next/link";
import { blockRegistry, toBlockInfo, MOI_POINTS } from "@jebi/core";
import { router, routerV2 } from "@/lib/server-config";
import { HeroFan } from "./_components/HeroFan";
import { Icon } from "./_components/ui/Icon";
import { HeroStage } from "./_components/landing/HeroStage";
import { LiveNumbers } from "./_components/landing/LiveNumbers";
import { BlocksMarquee } from "./_components/landing/BlocksMarquee";
import { PageFx } from "./_components/landing/PageFx";
import { FxStage } from "./_components/landing/FxStage";
import { Features, type FeatureBlock } from "./_components/landing/Features";
import { Roadmap } from "./_components/landing/Roadmap";
import type { LandingBlock } from "./_components/landing/preview";
import { toComposerBlock } from "./_lib/blocks";
import { commissionInfo } from "./_lib/commission";
import { EXTENSION_STORE_URL } from "./_lib/site";

// Static, re-rendered at most every 10 minutes: the commission terms (JEBI_FEE_BPS and the
// router's creatorShareBps, read on chain) follow the running server without a request per visit.
export const revalidate = 600;

const SURFACES = [
  { name: "Card site", body: "Every card has its own page and runs with any browser wallet.", now: true },
  { name: "X, with the JEBI extension", body: "Card links open into the card inside the timeline.", now: true },
  { name: "GIWA Wallet", body: "Cards render natively, with nothing to install.", now: false },
  { name: "Messengers", body: "Telegram and other chats show the same card.", now: false },
  { name: "Embeds", body: "Drop a card into any website or app.", now: false },
];

/** The chain call the "three steps" still runs through: bridge, wrap, buy. */
const STEPS = ["giwa.bridge.deposit-eth", "giwa.weth.wrap", "ammora.curve.buy"];
/** The registry blocks the "verified blocks" still brings in, from three different projects. */
const CHIPS = ["jebi.nft.mint", "quadrix.qduo.create", "sae.launchpad.buy"];

/** The creator's share of the commission on a 0.01 ETH run, in millionths of an ETH (fee-inclusive, as the router charges it). */
function creatorCutMicro(feeBps: number, creatorShareBps: number): number {
  const wei = 10n ** 16n; // 0.01 ETH
  const fee = wei - (wei * 10_000n) / BigInt(10_000 + feeBps);
  return Number((fee * BigInt(creatorShareBps)) / 10_000n / 10n ** 12n);
}

export default async function Home() {
  const blocks: LandingBlock[] = blockRegistry.blocks.map((b) => {
    const info = toComposerBlock(toBlockInfo(b), router, routerV2);
    return {
      id: b.id, name: b.name, label: b.label, description: b.description, category: b.category, chainId: b.chainId,
      routed: info.routed, project: { id: b.project.id, name: b.project.name, verified: b.project.verified },
    };
  });
  const pick = (ids: string[]): FeatureBlock[] =>
    ids.flatMap((id) => {
      const b = blocks.find((x) => x.id === id);
      return b ? [{ id: b.id, name: b.name, label: b.label, project: b.project.name, chainId: b.chainId }] : [];
    });
  const commission = await commissionInfo();

  return (
    <>
      <PageFx />
      <FxStage />
      <BlocksMarquee blocks={blocks} />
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

      <Features
        steps={pick(STEPS)}
        chips={pick(CHIPS)}
        cutMicro={commission ? creatorCutMicro(commission.feeBps, commission.creatorShareBps) : null}
        points={MOI_POINTS.creatorExecute}
      />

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
          <p className="mt-10 text-[13px] text-text-subtle">
            Public testnet contracts on GIWA Sepolia and Ethereum Sepolia. A block in the registry is not a partnership.
          </p>
        </div>
      </section>

      <Roadmap surfaces={SURFACES} />

      <section aria-labelledby="cta" className="cta container-page reveal pb-24 pt-12 md:pb-32 md:pt-16" style={{ maxWidth: 1280 }}>
        <div id="cta-panel" className="panel spot cta-panel">
          {/* Brand art: the swallow carrying the seed, from the hero photograph, fading into the panel. */}
          <div className="cta-art" aria-hidden="true">
            <div className="cta-art-zoom">
              <Image src="/img/hero.jpg" alt="" fill sizes="(max-width: 1023px) 100vw, 640px" quality={70} />
            </div>
          </div>
          <div className="cta-copy">
            <h2 id="cta" className="h-section">Make a card your followers can run</h2>
            <p className="mt-3 max-w-xl text-text-muted">
              Compose it from verified blocks, share the link, and earn when it runs. On X, the JEBI extension opens
              card links into the card.
            </p>
            <div className="cta-actions">
              <Link href="/compose" className="btn btn-light">Compose a card</Link>
              <Link href="/explore" className="btn btn-quiet">Browse cards</Link>
              <a href={EXTENSION_STORE_URL} target="_blank" rel="noopener noreferrer" className="btn btn-ghost cta-chrome">
                <Icon name="chrome" size={16} />Add to Chrome<Icon name="open" size={16} /><span className="sr-only"> (Chrome Web Store, opens in a new tab)</span>
              </a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
