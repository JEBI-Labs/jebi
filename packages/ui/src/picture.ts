/**
 * The card's picture (docs/images.md). A creator can pick one of the house photographs (a preset)
 * or upload their own; either way the choice is stored in the card's `icon` field as an absolute
 * URL on a JEBI origin:
 *
 *   preset  {origin}/img/cards/{name}.jpg   (name: one of PRESETS)
 *   upload  {origin}/api/images/{id}
 *
 * Only those URLs on an allowed origin become the card's full-bleed photograph. Any other icon stays
 * the small creator icon, and the photograph keeps following the call type.
 */

/** The house set (design/img), shipped as apps/web/public/img/cards/{name}.jpg and embedded in THUMBS. */
export const PRESETS = ['chain', 'mint', 'name', 'stamp', 'tip', 'seed', 'krw', 'airdrop', 'crew', 'meetup', 'whisky'] as const;
export type Preset = (typeof PRESETS)[number];

/** The house set, named for people (design/README.md, "Pictures"). Shared by the site and the extension. */
export const PRESET_NAMES: Record<Preset, string> = {
  chain: 'Joined blocks',
  mint: 'Brass pass',
  name: 'Paper tag',
  stamp: 'Stone seal',
  tip: 'Bowl of seeds',
  seed: 'Brass seed',
  krw: 'Won coin',
  airdrop: 'Wrapped parcel',
  crew: 'Running crew',
  meetup: 'Shared table',
  whisky: 'Whisky bottle',
};

/**
 * JEBI origins whose preset and upload URLs are card pictures (besides the page's own origin):
 * the site (jebi.app), its API alias (api.jebi.app), the www name that redirects to it, and the
 * Render service. Mirrored by apps/web/src/lib/cards.ts JEBI_ORIGINS (a test keeps them equal).
 */
export const DEFAULT_IMAGE_ORIGINS: readonly string[] = [
  'https://jebi.app',
  'https://www.jebi.app',
  'https://api.jebi.app',
  'https://jebi-app.onrender.com',
];

/** Upload ids are random url-safe slugs (apps/web/src/lib/images.ts `newImageId`). */
export const IMAGE_ID_RE = /^[A-Za-z0-9_-]{16,32}$/;

export type JebiPicture = { kind: 'preset'; name: Preset } | { kind: 'upload'; id: string };

function originOf(value: string): string | null {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

/** The page's own origin in a browser, or null on the server / where it is unknown. */
function pageOrigin(): string | null {
  try {
    const loc = (globalThis as { location?: { origin?: string } }).location;
    return loc?.origin && loc.origin !== 'null' ? loc.origin : null;
  } catch {
    return null;
  }
}

/** The allowed origins: the defaults, the given ones, and the page's own origin. */
export function imageOrigins(extra?: readonly (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const o of [...DEFAULT_IMAGE_ORIGINS, ...(extra ?? []), pageOrigin()]) {
    const n = o ? originOf(o) : null;
    if (n) out.add(n);
  }
  return [...out];
}

/**
 * What `icon` names when it is a JEBI card picture: exactly `{allowed origin}/img/cards/{preset}.jpg`
 * or `{allowed origin}/api/images/{id}`, with no query, fragment or credentials. Null otherwise.
 */
export function jebiPicture(icon: string | undefined | null, origins?: readonly (string | null | undefined)[]): JebiPicture | null {
  if (!icon) return null;
  let u: URL;
  try {
    u = new URL(icon);
  } catch {
    return null;
  }
  if (u.username || u.password || u.search || u.hash) return null;
  if (!imageOrigins(origins).includes(u.origin)) return null;
  const preset = /^\/img\/cards\/([a-z]+)\.jpg$/.exec(u.pathname);
  if (preset && (PRESETS as readonly string[]).includes(preset[1])) return { kind: 'preset', name: preset[1] as Preset };
  const upload = /^\/api\/images\/([^/]+)$/.exec(u.pathname);
  if (upload && IMAGE_ID_RE.test(upload[1])) return { kind: 'upload', id: upload[1] };
  return null;
}

/** True when `icon` is a JEBI card picture (preset or upload) on an allowed origin. */
export function isJebiPicture(icon: string | undefined | null, origins?: readonly (string | null | undefined)[]): boolean {
  return jebiPicture(icon, origins) !== null;
}

/** The absolute URL that stores a preset choice in a card's icon. */
export function presetUrl(origin: string, name: Preset): string {
  return `${origin.replace(/\/+$/, '')}/img/cards/${name}.jpg`;
}
