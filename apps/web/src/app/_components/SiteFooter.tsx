import Link from "next/link";
import { CHAIN_ID } from "@jebi/core";
import { CONTRACTS, EXTENSION_STORE_URL, GITHUB_URL, explorerAddressUrl } from "../_lib/site";
import { Address } from "./ui/bits";

export function SiteFooter() {
  return (
    <footer className="mt-auto" style={{ boxShadow: "inset 0 1px 0 var(--line)" }}>
      <div className="container-page grid grid-cols-2 gap-x-6 gap-y-10 py-12 md:gap-10 md:grid-cols-[1.4fr_1fr_1fr_1.6fr]">
        <div className="col-span-2 md:col-span-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/jebi-lockup-dark.svg" alt="JEBI" width={66} height={24} style={{ height: 24, width: "auto" }} loading="lazy" />
          <p className="mt-4 max-w-xs text-[14px] leading-6 text-text-muted">
            Any GIWA transaction, one shareable card.
          </p>
          <p className="meta mt-4" data-testid="network-indicator">
            <span>GIWA Sepolia testnet</span><span>Chain <span className="num">{CHAIN_ID}</span></span>
          </p>
        </div>
        <nav aria-label="Product">
          <h2 className="label">Product</h2>
          <ul className="mt-3 space-y-2 text-[14px] text-text-muted max-md:mt-1 max-md:space-y-0 max-md:[&_a]:flex max-md:[&_a]:min-h-10 max-md:[&_a]:items-center">
            <li><Link className="hover:text-text" href="/explore">Cards</Link></li>
            <li><Link className="hover:text-text" href="/compose">Compose</Link></li>
            <li><Link className="hover:text-text" href="/points">Points</Link></li>
            <li><Link className="hover:text-text" href="/registry">Block registry</Link></li>
            <li><Link className="hover:text-text" href="/registry/performance">Block performance</Link></li>
          </ul>
        </nav>
        <nav aria-label="Resources">
          <h2 className="label">Resources</h2>
          <ul className="mt-3 space-y-2 text-[14px] text-text-muted max-md:mt-1 max-md:space-y-0 max-md:[&_a]:flex max-md:[&_a]:min-h-10 max-md:[&_a]:items-center">
            <li><Link className="hover:text-text" href="/guide">Docs</Link></li>
            <li><Link className="hover:text-text" href="/guide/api">API reference</Link></li>
            <li><Link className="hover:text-text" href="/media-kit">Media kit</Link></li>
            <li><a className="hover:text-text" href={EXTENSION_STORE_URL} target="_blank" rel="noopener noreferrer">X extension</a></li>
            {GITHUB_URL && <li><a className="hover:text-text" href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub</a></li>}
          </ul>
        </nav>
        <div className="col-span-2 md:col-span-1">
          <h2 className="label">Contracts</h2>
          <ul className="mt-3 space-y-2 text-[14px] text-text-muted">
            {CONTRACTS.map((c) => (
              <li key={c.address} className="flex items-center justify-between gap-3">
                <span>{c.name}</span>
                <Address value={c.address} href={explorerAddressUrl(c.address)} align="end" />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </footer>
  );
}
