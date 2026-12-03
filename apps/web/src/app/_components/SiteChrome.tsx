"use client";

import { usePathname } from "next/navigation";
import { isEmbedPath } from "./embed-context";

/** The card page (/b/{shortId}) and its embed (/embed/{shortId}) are standalone views with their own chrome. */
export function isStandaloneCardPath(pathname: string | null): boolean {
  return !!pathname && (/^\/b\/[^/]+\/?$/.test(pathname) || isEmbedPath(pathname));
}

/** The site's header and footer, everywhere except the standalone card page. */
export function SiteChrome({ children }: { children: React.ReactNode }) {
  return isStandaloneCardPath(usePathname()) ? null : <>{children}</>;
}
