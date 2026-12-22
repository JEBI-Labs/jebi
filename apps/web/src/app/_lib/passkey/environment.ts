/**
 * In-app browsers (the page opened inside X, Instagram, KakaoTalk…). They run a web view, where
 * passkeys of another site do not work, so the page offers to continue in the real browser.
 * Pure functions over the user agent.
 */
const APPS: [RegExp, string][] = [
  [/KAKAOTALK/i, "KakaoTalk"],
  [/Instagram/i, "Instagram"],
  [/Twitter/i, "X"],
  [/Barcelona/i, "Threads"],
  [/FBAN|FBAV|FB_IAB/i, "Facebook"],
  [/\bLine\//i, "LINE"],
  [/NAVER\(inapp/i, "NAVER"],
  [/TikTok|musical_ly|BytedanceWebview/i, "TikTok"],
  [/LinkedInApp/i, "LinkedIn"],
];

/** The app whose in-app browser this is ("this app" when it does not say), or null for a real browser. */
export function inAppBrowser(ua: string): string | null {
  for (const [re, name] of APPS) if (re.test(ua)) return name;
  if (/Android/.test(ua) && /; wv\)/.test(ua)) return "this app";
  // Every real iOS browser says Safari/; a bare web view does not.
  if (/iPhone|iPad|iPod/.test(ua) && /AppleWebKit/.test(ua) && !/Safari\//.test(ua)) return "this app";
  return null;
}

/** A link that hands `url` to the phone's own browser, or null when there is none to offer. */
export function openInBrowserLink(url: string, ua: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:") return null;
  if (/KAKAOTALK/i.test(ua)) return `kakaotalk://web/openExternal?url=${encodeURIComponent(u.href)}`;
  if (/\bLine\//i.test(ua)) { u.searchParams.set("openExternalBrowser", "1"); return u.href; }
  if (/Android/.test(ua)) return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;action=android.intent.action.VIEW;end`;
  if (/iPhone|iPad|iPod/.test(ua)) return `x-safari-${u.href}`;
  return null;
}

/** Whether a page on `hostname` may use passkeys of `rpId` (that host itself or a subdomain of it). */
export function hostMatches(hostname: string, rpId: string): boolean {
  return hostname === rpId || hostname.endsWith(`.${rpId}`);
}
