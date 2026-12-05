"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { WalletButton } from "./wallet";
import { Dialog } from "./ui/Dialog";
import { Icon } from "./ui/Icon";

const NAV = [
  { href: "/explore", label: "Cards", match: ["/explore", "/b"] },
  { href: "/compose", label: "Compose", match: ["/compose"] },
  { href: "/registry", label: "Blocks", match: ["/registry"] },
  { href: "/points", label: "Points", match: ["/points"] },
  { href: "/guide", label: "Docs", match: ["/guide"] },
];

/**
 * In the desktop header from 1024 px only (.nav-wide): with a connected wallet (address + MOI) one
 * more link does not fit at 821–900 px. Narrower screens have it in the menu; every page has it in
 * the footer.
 */
const DASHBOARD = { href: "/dashboard", label: "Dashboard", match: ["/dashboard"] };

export function SiteHeader() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const isActive = (m: string[]) => m.some((href) => pathname === href || pathname.startsWith(`${href}/`));

  return (
    <header className="site-header" data-over={pathname === "/"}>
      <a href="#main" className="sr-only-focusable btn btn-light btn-sm absolute left-4 top-3 z-40">Skip to content</a>
      <nav className="site-nav" aria-label="Main">
        <Link href="/" className="logo" aria-label="JEBI home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/jebi-lockup-dark.svg" alt="JEBI" width={72} height={26} />
        </Link>
        {/* Cards, Compose, Blocks, Points, Dashboard (wide screens), Docs last. */}
        {[...NAV.slice(0, 4), DASHBOARD, ...NAV.slice(4)].map((item) => (
          <Link key={item.href} href={item.href} className={item === DASHBOARD ? "nav-link nav-wide" : "nav-link"} aria-current={isActive(item.match) ? "page" : undefined}>
            {item.label}
          </Link>
        ))}
        <span className="ml-auto" />
        <WalletButton />
        <button type="button" className="btn btn-quiet btn-icon nav-toggle" style={{ borderRadius: 10 }} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          <span className="sr-only">Open menu</span>
          <Icon name="menu" />
        </button>
      </nav>
      <Dialog open={open} onClose={() => setOpen(false)} title="Menu" labelledBy="menu-title">
        <ul className="row-list mt-4">
          {[...NAV.slice(0, 3), { href: "/registry/performance", label: "Block performance", match: [] as string[] }, NAV[3], DASHBOARD, ...NAV.slice(4)].map((item) => (
            <li key={item.href}>
              <Link href={item.href} onClick={() => setOpen(false)} className="flex h-14 items-center justify-between text-[17px] text-text" aria-current={pathname === item.href ? "page" : undefined}>
                {item.label}
                <Icon name="arrow-right" className="text-text-subtle" />
              </Link>
            </li>
          ))}
        </ul>
        <p className="live mt-4"><span className="seed-dot" aria-hidden="true" />Live on GIWA Sepolia</p>
      </Dialog>
    </header>
  );
}
