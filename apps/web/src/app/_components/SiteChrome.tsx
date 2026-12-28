"use client";

import { usePathname } from "next/navigation";

/** The card page (/b/{shortId}) and its signing page (/b/{shortId}/run) are standalone views with their own minimal chrome. */
export function isStandaloneCardPath(pathname: string | null): boolean {
  return !!pathname && /^\/b\/[^/]+(\/run)?\/?$/.test(pathname);
}

/** The site's header and footer, everywhere except the standalone card page. */
export function SiteChrome({ children }: { children: React.ReactNode }) {
  return isStandaloneCardPath(usePathname()) ? null : <>{children}</>;
}
