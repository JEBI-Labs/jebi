import Image from "next/image";
import Link from "next/link";
import { blockRegistry, toBlockInfo, CHAIN_MAX_STAGES, MOI_POINTS } from "@jebi/core";
import { baseUrl, router, routerV2 } from "@/lib/server-config";
import { HeroFan } from "./_components/HeroFan";
import { HeroStage } from "./_components/landing/HeroStage";
import { LinkToCard } from "./_components/landing/LinkToCard";
import { MiniComposer } from "./_components/landing/MiniComposer";
import { LiveNumbers } from "./_components/landing/LiveNumbers";
import { BlocksMarquee } from "./_components/landing/BlocksMarquee";
import { PageFx } from "./_components/landing/PageFx";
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
] as const;

/** The blocks the "A link becomes a card" preview chains: mint, wrap, tip. */
const DEMO = ["jebi.nft.mint", "giwa.weth.wrap", "jebi.eth.transfer"];

/** The run the "make one" door prices, in ETH. An example, labelled as one. */
const EXAMPLE_RUN = "0.01";

/** The creator's share of the commission on EXAMPLE_RUN (fee-inclusive, as the router charges it). */
function creatorCut(feeBps: number, creatorShareBps: number): string {
  const wei = 10n ** 16n; // 0.01 ETH
  const fee = wei - (wei * 10_000n) / BigInt(10_000 + feeBps);
  const cut = Number((fee * BigInt(creatorShareBps)) / 10_000n) / 1e18;
  return cut.toFixed(6).replace(/0+$/, "");
}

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

      <section id="how" aria-labelledby="doors-title" className="container-page land-section" style={{ maxWidth: 1280 }}>
        <div className="reveal land-head" data-stagger="">
          <h2 id="doors-title" className="h-section">Run one, or make one</h2>
        </div>
        <div className="doors reveal mt-10" data-stagger="">
          <article className="door panel spot" aria-labelledby="door-run">
            <h3 id="door-run" className="door-title">I saw a card on X</h3>
            <p className="door-lede">Card links open into the card, right in the timeline. One pill runs it; your wallet confirms each step.</p>
            <div className="door-stage">
              {demo.length === DEMO.length && <LinkToCard blocks={demo} host={hostOf(baseUrl)} />}
            </div>
            <ul className="door-surfaces" aria-label="Where cards run">
              {SURFACES.map((s) => (
                <li key={s.name} data-now={s.now || undefined} title={s.body}>
                  {s.now && <span className="seed-dot" aria-hidden="true" />}
                  {s.name}{s.now ? "" : ", not yet"}
                </li>
              ))}
            </ul>
            <div className="door-cta">
              <a href={EXTENSION_STORE_URL} target="_blank" rel="noreferrer" className="btn btn-light">Add to Chrome</a>
              <Link href="/explore" className="btn btn-quiet">Browse cards</Link>
            </div>
          </article>

          <article id="compose" className="door door-make panel spot" aria-labelledby="door-make">
            <h3 id="door-make" className="door-title">I want to make one</h3>
            <p className="door-lede">Chain up to three verified blocks into a card. Publishing needs nobody&apos;s approval, and you earn each time it runs.</p>
            <div className="door-stage">
              <MiniComposer blocks={blocks} composeMax={CHAIN_MAX_STAGES} />
            </div>
            {commission && (
              <p className="door-earn">
                <span className="door-tag">Example</span>
                <span>
                  A follower runs {EXAMPLE_RUN} ETH through your card: you get{" "}
                  <span className="num text-amber-text">{creatorCut(commission.feeBps, commission.creatorShareBps)} ETH</span>,
                  plus <span className="num text-amber-text">+{MOI_POINTS.creatorExecute} MOI</span>. Testnet amounts, real terms.
                </span>
              </p>
            )}
          </article>
        </div>
      </section>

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
    </>
  );
}
