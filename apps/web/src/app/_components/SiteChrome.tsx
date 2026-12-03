"use client";

import { usePathname } from "next/navigation";

/** The card page (/b/{shortId}) and its embed (/embed/{shortId}) are standalone views with their own chrome. */
export function isStandaloneCardPath(pathname: string | null): boolean {
  return !!pathname && /^\/(b|embed)\/[^/]+\/?$/.test(pathname);
}

/** The site's header and footer, everywhere except the standalone card page. */
export function SiteChrome({ children }: { children: React.ReactNode }) {
  return isStandaloneCardPath(usePathname()) ? null : <>{children}</>;
}
