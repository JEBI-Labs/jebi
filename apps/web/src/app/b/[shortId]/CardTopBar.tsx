"use client";

import Link from "next/link";
import { WalletButton } from "../../_components/wallet";

/** The card page's only chrome: the JEBI mark (home) and the wallet control. */
export function CardTopBar() {
  return (
    <header className="cp-top">
      <Link href="/" className="cp-mark" aria-label="JEBI home">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo/jebi-lockup-dark.svg" alt="JEBI" width={66} height={24} />
      </Link>
      <WalletButton />
    </header>
  );
}
