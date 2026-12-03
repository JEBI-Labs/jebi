import "./embed.css";

/**
 * The embed's frame: no site chrome (SiteChrome), a transparent page, the card surface only.
 * The navigation guard that keeps this document on /embed/* lives at the root (EmbedNavGuard in
 * providers.tsx), because this layout unmounts the moment the route changes.
 */
export default function EmbedLayout({ children }: { children: React.ReactNode }) {
  return <div className="em">{children}</div>;
}
