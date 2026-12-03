import type { Metadata } from "next";
import Link from "next/link";
import { CHAIN_ID, CHAIN_ID_HEX, MOI_POINTS } from "@jebi/core";
import { AddNetworkButton } from "../_components/AddNetworkButton";
import { CopyButton } from "../_components/CopyButton";
import { Address } from "../_components/ui/bits";
import { Icon } from "../_components/ui/Icon";
import { CONTRACTS, EXTENSION_ZIP, FAUCETS, GIWA_ADD_CHAIN, METAMASK_URL, OKX_URL, explorerAddressUrl } from "../_lib/site";

export const metadata: Metadata = {
  title: "Docs",
  description: "Get started with JEBI: supported wallets, add GIWA Sepolia, get test ETH, run a card, compose your own, install the X extension, contract addresses.",
};

const SECTIONS = [
  { id: "wallets", title: "Wallets" },
  { id: "network", title: "Add the network" },
  { id: "faucet", title: "Get test ETH" },
  { id: "run", title: "Run a card" },
  { id: "compose", title: "Compose a card" },
  { id: "extension", title: "Cards on X" },
  { id: "contracts", title: "Contracts" },
];

function Section({ n, id, title, children }: { n: number; id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="reveal grid gap-x-8 gap-y-3 py-10 md:grid-cols-[48px_minmax(0,1fr)]" style={{ boxShadow: "inset 0 1px 0 var(--line)" }}>
      <span className="step-num md:pt-2">{String(n).padStart(2, "0")}</span>
      <div className="min-w-0">
        <h2 id={`${id}-title`} className="h-section">{title}</h2>
        <div className="mt-4 flex flex-col gap-4 text-[16px] leading-6 text-text-muted">{children}</div>
      </div>
    </section>
  );
}

export default function GuidePage() {
  return (
    <div className="container-page page">
      <div className="grid gap-x-16 lg:grid-cols-[200px_minmax(0,720px)]">
        <aside className="hidden lg:block">
          <nav aria-label="On this page" className="sticky top-28 flex flex-col gap-1 text-[14px]">
            <p className="label mb-2">On this page</p>
            {SECTIONS.map((s) => (
              <a key={s.id} href={`#${s.id}`} className="rounded-sm py-1 text-text-muted hover:text-text">{s.title}</a>
            ))}
            <Link href="/registry" className="mt-4 rounded-sm py-1 text-text-muted hover:text-text">Block registry</Link>
            <Link href="/registry/performance" className="rounded-sm py-1 text-text-muted hover:text-text">Block performance</Link>
            <Link href="/guide/api" className="rounded-sm py-1 text-text-muted hover:text-text">API reference</Link>
            <Link href="/guide/embed" className="rounded-sm py-1 text-text-muted hover:text-text">Embed a card</Link>
          </nav>
        </aside>

        <div className="min-w-0">
          <header className="pb-10">
            <h1 className="h-page">Docs</h1>
            <p className="lede mt-3">
              Getting started with JEBI. Cards run on GIWA Sepolia, the GIWA testnet: transactions are real
              on-chain transactions, paid in test ETH from a faucet.
            </p>
            <p className="meta mt-4 leading-7 lg:hidden">
              {SECTIONS.map((s) => <span key={s.id}><a className="hover:text-text" href={`#${s.id}`}>{s.title}</a></span>)}
              <span><Link className="hover:text-text" href="/registry">Block registry</Link></span>
              <span><Link className="hover:text-text" href="/registry/performance">Block performance</Link></span>
              <span><Link className="hover:text-text" href="/guide/api">API reference</Link></span>
              <span><Link className="hover:text-text" href="/guide/embed">Embed a card</Link></span>
            </p>
          </header>

          <Section n={1} id="wallets" title="Wallets">
            <p>
              JEBI supports <span className="text-text">MetaMask</span> and <span className="text-text">OKX Wallet</span>,
              and works with any browser wallet that announces itself to the page (EIP-6963). Connect wallet lists
              the wallets found in your browser; the one you used last connects directly next time.
            </p>
            <ul className="row-list panel px-5 text-[15px]">
              {[["MetaMask", METAMASK_URL], ["OKX Wallet", OKX_URL]].map(([name, url]) => (
                <li key={name} className="flex items-center justify-between gap-3 py-4">
                  <span className="font-medium text-text">{name}</span>
                  <a className="btn btn-quiet btn-sm" href={url} target="_blank" rel="noopener noreferrer">Install <Icon name="open" size={14} /></a>
                </li>
              ))}
            </ul>
            <p>
              <span className="text-text">One confirmation for a chain call.</span> A chain call normally asks you to
              confirm each step. With a wallet that has smart-account batching (EIP-5792 over EIP-7702, live on GIWA
              Sepolia), the card collects every step&apos;s input up front and runs the steps on one chain in a single
              confirmation; the card then reads &ldquo;Run all N steps&rdquo;. A step on another chain, such as a
              bridge, still runs on its own. Without batching the same card runs step by step.
            </p>
          </Section>

          <Section n={2} id="network" title="Add the network">
            <p>
              One click adds GIWA Sepolia to your connected wallet and switches to it. If no wallet is connected
              yet, you choose one first.
            </p>
            <div><AddNetworkButton /></div>
            <dl className="row-list panel px-5 text-[14px]">
              {[
                ["Network name", GIWA_ADD_CHAIN.chainName, false],
                ["RPC URL", GIWA_ADD_CHAIN.rpcUrls[0], true],
                ["Chain ID", `${CHAIN_ID} (${CHAIN_ID_HEX})`, true],
                ["Currency", "ETH", false],
                ["Explorer", GIWA_ADD_CHAIN.blockExplorerUrls[0], true],
              ].map(([k, v, mono]) => (
                <div key={k as string} className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-text-subtle">{k}</dt>
                  <dd className={`min-w-0 break-all text-right text-text ${mono ? "num text-[13px]" : ""}`}>{v}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section n={3} id="faucet" title="Get test ETH">
            <p>Paste your wallet address into a faucet. A small amount covers many cards.</p>
            <ul className="flex flex-wrap gap-2">
              {FAUCETS.map((f) => (
                <li key={f.url}>
                  <a className="btn btn-quiet btn-sm" href={f.url} target="_blank" rel="noopener noreferrer">{f.name} <Icon name="open" size={14} /></a>
                </li>
              ))}
            </ul>
          </Section>

          <Section n={4} id="run" title="Run a card">
            <p>
              Open <Link className="link" href="/explore">Cards</Link>, connect your wallet on any card, press its
              action and confirm in your wallet. If you are on another network or short of ETH, the card says
              what to do. Every confirmed run earns <span className="num text-amber-text">+{MOI_POINTS.execute} MOI</span>.
            </p>
            <p>
              A card marked <span className="text-text">Dojang verified</span> comes from a creator with a Dojang
              attestation on GIWA and uses only blocks from the <Link className="link" href="/registry">registry</Link>.
              A card without the seal asks you to review it before you sign.
            </p>
          </Section>

          <Section n={5} id="compose" title="Compose a card">
            <p>
              Open <Link className="link" href="/compose">Compose</Link>, pick one block or chain up to five, fill
              in the details, sign to publish (no gas) and you get a link to share. The first run by someone else earns{" "}
              <span className="num text-amber-text">+{MOI_POINTS.cardCreate} MOI</span>, and each run by someone
              else earns <span className="num text-amber-text">+{MOI_POINTS.creatorExecute} MOI</span>. Steps that send ETH
              or spend a token (WETH, tETH, USDC) through JebiRouter include a 1% commission in the amount; 70% of it is yours to
              withdraw from <Link className="link" href="/points#earnings">Points</Link>.
            </p>
          </Section>

          <Section n={6} id="extension" title="Cards on X">
            <p>
              The JEBI extension for Chrome renders card links as runnable cards inside the X timeline, and adds a JEBI menu
              to every post: Send MOI (an ETH tip to the author), Reply with a card, Compose a card, and Mint this post as
              an NFT.
            </p>
            <ol className="row-list panel px-5 text-[15px]">
              <li className="flex flex-wrap items-center justify-between gap-3 py-4">
                <span className="flex gap-4"><span className="step-num mt-1">1</span><span>Download the extension and unzip it.</span></span>
                <a className="btn btn-quiet btn-sm" href={EXTENSION_ZIP} download><Icon name="download" /> jebi-extension.zip</a>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-3 py-4">
                <span className="flex gap-4"><span className="step-num mt-1">2</span><span>Open <span className="num text-[14px] text-text">chrome://extensions</span>, turn on Developer mode, press Load unpacked and choose the folder.</span></span>
                <CopyButton value="chrome://extensions" label="Copy address" toastTitle="Copied chrome://extensions" />
              </li>
              <li className="flex gap-4 py-4"><span className="step-num mt-1">3</span><span>Open x.com. Posts with a JEBI card link now show the card.</span></li>
            </ol>
          </Section>

          <Section n={7} id="contracts" title="Contracts">
            <p>JEBI contracts on GIWA Sepolia, chain <span className="num">{CHAIN_ID}</span>. Partner contracts are listed per block in the <Link className="link" href="/registry">registry</Link>.</p>
            <ul className="row-list panel px-5">
              {CONTRACTS.map((c) => (
                <li key={c.address} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <span>
                    <span className="block text-[15px] font-medium text-text">{c.name}</span>
                    <span className="block text-[13px] text-text-subtle">{c.note}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    <Address value={c.address} href={explorerAddressUrl(c.address)} align="end" />
                    <CopyButton value={c.address} label="Copy address" toastTitle="Address copied" iconOnly className="btn btn-quiet btn-icon btn-sm" />
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>
    </div>
  );
}
