/**
 * Opening the current page inside a wallet app's own browser, for browsers that have no wallet
 * (a phone's browser, X's in-app browser). Pure functions, so the encoding is unit-tested.
 *
 * Formats, as documented by the wallets (checked 2026-11):
 *  - MetaMask: `https://link.metamask.io/dapp/{dappUrl}` (docs.metamask.io, "Use deeplinks"). The app
 *    takes everything after `/dapp/` verbatim (path, query and fragment) and adds `https://` when the
 *    scheme is missing (metamask-mobile, DeeplinkManager/handlers/intent/handleDappUrl.ts). The
 *    documented form has no scheme, so an https URL is passed without it.
 *  - OKX: two apps, each with its own scheme. The OKX exchange app takes
 *    `okx://wallet/dapp/url?dappUrl={encodeURIComponent(url)}` (OKX Web3 Build docs, "App Universal
 *    Link"). The separate OKX Wallet app (com.okx.wallet) takes `okxwallet://`: OKX's own @okxconnect
 *    SDK names that scheme, and DePay's widgets use it with the same dapp path. A scheme nobody
 *    handles does nothing at all, with no error a page can see, so the sheet tries both and then says
 *    what else to do. The docs also wrap the link in a www.okx.com page, but some mobile networks
 *    block that site (seen on 2026-12-31).
 */

export const METAMASK_DAPP_BASE = "https://link.metamask.io/dapp/";
const OKX_DAPP_PATH = "wallet/dapp/url?dappUrl=";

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

/** Opens `pageUrl` in the browser of the OKX Wallet app ("wallet") or the OKX exchange app ("exchange"). */
export function okxDeeplink(pageUrl: string, app: "wallet" | "exchange"): string {
  return `${app === "wallet" ? "okxwallet" : "okx"}://${OKX_DAPP_PATH}${encodeURIComponent(pageUrl)}`;
}

/** How long a tapped app link gets to take the screen before the page treats it as not opened. */
export const APP_OPEN_WAIT_MS = 1500;

/**
 * Tries app links in turn and calls `onFailed` when none of them left the page. `left` reports
 * whether an app has taken the screen since the tap. Two links at most: browsers open an app only
 * for a few seconds after a tap.
 */
export function openFirstApp(
  links: string[],
  env: { go: (link: string) => void; left: () => boolean; wait: (fn: () => void, ms: number) => unknown },
  onFailed: () => void,
): void {
  const [next, ...rest] = links;
  if (!next) return onFailed();
  env.go(next);
  env.wait(() => {
    if (!env.left()) openFirstApp(rest, env, onFailed);
  }, APP_OPEN_WAIT_MS);
}

/** Where to get an OKX app with a wallet: the phone's own store, never okx.com. */
export function okxStoreLink(ua: string): string {
  return /Android/i.test(ua) ? "https://play.google.com/store/apps/details?id=com.okx.wallet" : "https://apps.apple.com/app/id6743309484";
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
