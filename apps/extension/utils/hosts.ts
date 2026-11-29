/**
 * Which hosts serve JEBI cards, derived from the build-time env.
 *
 * WXT_API_BASE is the site the extension talks to (its host is always a card host);
 * WXT_EXTRA_HOSTS is an optional comma-separated list of further hosts whose `/b/{id}` links
 * are the same cards — e.g. the apex domain next to `www.`, or the Render URL before DNS moves.
 * Pure: used by the content script at runtime and by wxt.config.ts for host permissions.
 */

export const DEFAULT_API_BASE = 'http://localhost:3000';

/** `host[:port]` of a base URL, or null when it does not parse. */
export function hostOf(base: string): string | null {
  try {
    return new URL(base).host || null;
  } catch {
    return null;
  }
}

/** Normalises one WXT_EXTRA_HOSTS entry: bare host, URL or host/path all reduce to `host[:port]`. */
export function normalizeHost(entry: string): string | null {
  const raw = entry.trim().toLowerCase();
  if (!raw) return null;
  const withScheme = /^[a-z]+:\/\//.test(raw) ? raw : `https://${raw}`;
  const host = hostOf(withScheme);
  return host && /^[a-z0-9.-]+(:\d+)?$/.test(host) ? host : null;
}

/** Every configured card host, API host first, de-duplicated. Malformed entries are dropped. */
export function cardHosts(apiBase: string | undefined, extraHosts: string | undefined): string[] {
  const out: string[] = [];
  const push = (h: string | null) => {
    if (h && !out.includes(h)) out.push(h);
  };
  push(hostOf(apiBase || DEFAULT_API_BASE) ?? hostOf(DEFAULT_API_BASE));
  for (const entry of (extraHosts ?? '').split(',')) push(normalizeHost(entry));
  return out;
}

const isLocal = (host: string) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);

/** Origins of the card hosts (`http` for localhost, `https` otherwise): where generated card pictures live. */
export function hostOrigins(hosts: string[]): string[] {
  return [...new Set(hosts.map((h) => `${isLocal(h) ? 'http' : 'https'}://${h}`))];
}

/** Manifest match patterns for the given hosts (`http` for localhost, `https` otherwise; no port). */
export function hostPermissionPatterns(hosts: string[]): string[] {
  return [...new Set(hosts.map((h) => `${isLocal(h) ? 'http' : 'https'}://${h.replace(/:\d+$/, '')}/*`))];
}

/** The public link of a card on the configured site. */
export function cardLink(apiBase: string, shortId: string): string {
  return `${apiBase.replace(/\/+$/, '')}/b/${shortId}`;
}

/** X's post intent with the card link in the text. */
export function postIntentUrl(text: string): string {
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
}

/** What a shared card says on X. */
export function shareText(url: string, title?: string): string {
  return title ? `${title} — run it in one tap on JEBI ${url}` : `Run this card in one tap on JEBI ${url}`;
}
