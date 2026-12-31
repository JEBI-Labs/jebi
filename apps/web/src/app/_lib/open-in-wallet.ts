/**
 * Opening the current page inside a wallet app's own browser, for browsers that have no wallet
 * (a phone's browser, X's in-app browser). Pure functions, so the encoding is unit-tested.
 *
 * Formats, as documented by the wallets (checked 2026-11):
 *  - MetaMask: `https://link.metamask.io/dapp/{dappUrl}` (docs.metamask.io, "Use deeplinks"). The app
 *    takes everything after `/dapp/` verbatim (path, query and fragment) and adds `https://` when the
 *    scheme is missing (metamask-mobile, DeeplinkManager/handlers/intent/handleDappUrl.ts). The
 *    documented form has no scheme, so an https URL is passed without it.
 *  - OKX Wallet: `okx://wallet/dapp/url?dappUrl={encodeURIComponent(url)}` (OKX Web3 Build docs, "App
 *    Universal Link"). Used directly: the docs also wrap it in a www.okx.com page that covers a missing
 *    app, but some mobile networks block that site (seen on 2026-12-31), and then the app never opens.
 *    Without the app the link does nothing, so the sheet links to the app stores as well.
 */

export const METAMASK_DAPP_BASE = "https://link.metamask.io/dapp/";
export const OKX_DAPP_SCHEME = "okx://wallet/dapp/url?dappUrl=";

/**
 * Marks a page URL handed to a wallet app: arriving with it, the page connects the wallet at once,
 * so tapping "Open in MetaMask" in X's browser ends on the card with the wallet's connect prompt
 * already up (no second "Connect wallet" tap). A fragment, so the server and caches never see it.
 */
export const CONNECT_INTENT = "jebi-connect";

/** `pageUrl` with the connect mark as its fragment (any other fragment is replaced). */
export function withConnectIntent(pageUrl: string): string {
  try {
    const u = new URL(pageUrl);
    u.hash = CONNECT_INTENT;
    return u.toString();
  } catch {
    return pageUrl;
  }
}

/** Whether a location hash (with or without its `#`) carries the connect mark. */
export function hasConnectIntent(hash: string): boolean {
  return hash.replace(/^#/, "") === CONNECT_INTENT;
}

/** MetaMask's dapp link for `pageUrl`: https URLs without their scheme, anything else as is. */
export function metamaskDappLink(pageUrl: string): string {
  const rest = pageUrl.startsWith("https://") ? pageUrl.slice("https://".length) : pageUrl;
  return METAMASK_DAPP_BASE + rest;
}

/** The okx:// deeplink that opens `pageUrl` in OKX Wallet's Discover browser. */
export function okxDeeplink(pageUrl: string): string {
  return OKX_DAPP_SCHEME + encodeURIComponent(pageUrl);
}

/** Where to get the OKX app: the phone's own store, never okx.com. */
export function okxStoreLink(ua: string): string {
  return /Android/i.test(ua) ? "https://play.google.com/store/apps/details?id=com.okinc.okex.gp" : "https://apps.apple.com/app/id1327268470";
}

/**
 * A phone or tablet browser, from its user agent. iPadOS reports a desktop Mac UA, so a Mac UA
 * with a multi-touch screen counts as a tablet.
 */
export function isMobileBrowser(ua: string, maxTouchPoints = 0): boolean {
  if (/Android|iPhone|iPad|iPod|Mobile|Windows Phone|webOS|BlackBerry|Opera Mini/i.test(ua)) return true;
  return /Macintosh/.test(ua) && maxTouchPoints > 1;
}

/**
 * What the wallet controls offer in this browser:
 *  - "checking": before hydration, or while wallets may still announce themselves (EIP-6963);
 *  - "available": at least one wallet was found;
 *  - "install": none on a desktop browser, so the picker's install links;
 *  - "open-in-app": none on a phone (a mobile browser or an app's in-app browser), so open the page
 *    in a wallet app's browser instead.
 * Conservative: a wallet that announces itself late flips the state back to "available".
 */
export type WalletAvailability = "checking" | "available" | "install" | "open-in-app";

export function walletAvailability(input: {
  mounted: boolean;
  discoveryDone: boolean;
  walletCount: number;
  mobile: boolean;
}): WalletAvailability {
  if (input.walletCount > 0) return "available";
  if (!input.mounted || !input.discoveryDone) return "checking";
  return input.mobile ? "open-in-app" : "install";
}

/** How long wallets get to announce themselves after load before "no wallet" is concluded. */
export const DISCOVERY_WINDOW_MS = 700;
