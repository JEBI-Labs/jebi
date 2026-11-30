import "./card-page.css";
import { CardTopBar } from "./CardTopBar";

/**
 * The card page is a standalone view of one card (the link people open from X): no site
 * navigation or footer (see SiteChrome), only the mark and the wallet control. Wraps the page,
 * its loading skeleton, its 404 and its error state.
 */
export default function CardPageLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="cp">
      <CardTopBar />
      {children}
    </div>
  );
}
