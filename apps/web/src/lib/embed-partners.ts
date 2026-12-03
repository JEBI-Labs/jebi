/**
 * Card embeds (/embed/<shortId>): who may frame them, who gets sponsored gas inside a frame, and
 * which cards or creators are kept out. Pure and small on purpose: proxy.ts imports it on every
 * /embed request, so it must not pull in lib/config.ts (Prisma, viem clients).
 *
 *   JEBI_EMBED_PARTNERS  "<slug>=<origin>[ <origin>...],<slug>=..."  framing allowlist; empty = no framing
 *   JEBI_EMBED_SPONSOR   partner slugs whose frames may use sponsored gas; empty = none
 *   JEBI_EMBED_EXCLUDE   card short ids and creator addresses that never render in a frame
 *   JEBI_EMBED_OPEN      "true": any https site may frame a card, in restricted mode (see
 *                        classifyFrame); default off = the partner allowlist only
 *
 * A malformed JEBI_EMBED_PARTNERS turns partner framing off entirely (fail closed) and logs a warning.
 */

export const EMBED_SLUG_RE = /^[a-z0-9-]{2,32}$/;
const SHORT_ID_RE = /^[0-9a-z]{4,16}$/;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const VIA_RE = /^embed(:[a-z0-9-]{2,32})?$/;
/**
 * The only path a partner may frame: /embed/<shortId>, exactly (case-sensitive, no trailing or
 * nested segment, nothing encoded). Every other path gets DENY and frame-ancestors 'none'.
 */
export const EMBED_PATH_RE = /^\/embed\/[0-9a-z]{4,16}$/;

export interface EmbedPartners {
  /** slug → its exact origins. Empty when unset or malformed. */
  partners: Map<string, string[]>;
  problems: string[];
}

export interface EmbedExclude {
  ids: Set<string>;
  /** Lowercased creator addresses. */
  creators: Set<string>;
}

export interface EmbedEnv {
  partners: Map<string, string[]>;
  sponsor: string[];
  exclude: EmbedExclude;
  /** JEBI_EMBED_OPEN=true: unknown sites may frame cards in restricted mode. */
  open: boolean;
  /** Plain-http loopback origins accepted (local testing only, see allowsLoopbackPartners). */
  loopback: boolean;
  problems: string[];
}

/**
 * How one /embed request is served, from the browser-set Referer (a page cannot forge another
 * site's Referer, only strip it):
 *  - partner:    the Referer's origin is a partner's; only that partner's origins may frame it,
 *                and the frame gets every embeddable card and the partner's sponsorship;
 *  - restricted: JEBI_EMBED_OPEN is on and the Referer is unknown or missing; any https site may
 *                frame it, recipient-safe cards only, no sponsorship, a visible risk line;
 *  - closed:     JEBI_EMBED_OPEN is off: the allowlist as configured (every partner origin, or
 *                'none'), exactly as before open mode; the partner comes from ?partner.
 */
export type FrameClass =
  | { mode: 'partner'; slug: string; origins: string[] }
  | { mode: 'restricted'; site: string | null }
  | { mode: 'closed' };

/** The Referer's origin, or null when it is missing or not an http(s) URL. */
export function refererOrigin(referer: string | null | undefined): string | null {
  if (!referer) return null;
  try {
    const u = new URL(referer);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

export function classifyFrame(referer: string | null | undefined, env: EmbedEnv): FrameClass {
  if (!env.open) return { mode: 'closed' };
  const origin = refererOrigin(referer);
  if (origin) {
    for (const [slug, origins] of env.partners) if (origins.includes(origin)) return { mode: 'partner', slug, origins };
  }
  return env.open ? { mode: 'restricted', site: origin } : { mode: 'closed' };
}

/** The frame-ancestors directive for a classified request. Never `*`, `http:` or `data:`. */
export function frameAncestorsFor(c: FrameClass, env: EmbedEnv): string {
  if (c.mode === 'partner') return `frame-ancestors ${c.origins.join(' ')}`;
  if (c.mode === 'restricted') return `frame-ancestors https:${env.loopback ? ' http://localhost:* http://127.0.0.1:*' : ''}`;
  return frameAncestors(env.partners);
}

/**
 * One origin as it may appear in a CSP `frame-ancestors` list: exactly `scheme://host[:port]`,
 * https only (plain http only for localhost and 127.0.0.1 outside production), ASCII host, and
 * none of the characters that could end or extend the directive.
 */
export function isPartnerOrigin(o: string, production: boolean): boolean {
  if (!o || /[*'";,\s]/.test(o)) return false;
  if (/[^\x21-\x7e]/.test(o)) return false;
  let url: URL;
  try {
    url = new URL(o);
  } catch {
    return false;
  }
  if (url.origin !== o) return false;
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:' && !production) return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  return false;
}

export function parsePartners(raw: string | undefined, production: boolean): EmbedPartners {
  const partners = new Map<string, string[]>();
  const text = (raw ?? '').trim();
  if (!text) return { partners, problems: [] };
  const problems: string[] = [];
  for (const entry of text.split(',')) {
    const item = entry.trim();
    if (!item) continue;
    const eq = item.indexOf('=');
    const slug = eq < 0 ? item : item.slice(0, eq).trim();
    // Scheme and host are case-insensitive: compare and send them lowercased.
    const origins = eq < 0 ? [] : item.slice(eq + 1).trim().split(/\s+/).filter(Boolean).map((o) => o.toLowerCase());
    if (!EMBED_SLUG_RE.test(slug)) { problems.push(`"${slug.slice(0, 40)}" is not a partner slug`); continue; }
    if (!origins.length) { problems.push(`${slug}: no origin`); continue; }
    const bad = origins.find((o) => !isPartnerOrigin(o, production));
    if (bad !== undefined) { problems.push(`${slug}: "${bad.slice(0, 80)}" is not an allowed origin`); continue; }
    const list = partners.get(slug) ?? [];
    for (const o of origins) if (!list.includes(o)) list.push(o);
    partners.set(slug, list);
  }
  // Fail closed: one bad entry and nothing may frame the embed until the value is fixed.
  if (problems.length) return { partners: new Map(), problems };
  return { partners, problems };
}

/** Partner slugs (comma- or space-separated); malformed entries are dropped and reported. */
export function parseSlugList(raw: string | undefined): { slugs: string[]; problems: string[] } {
  const slugs: string[] = [];
  const problems: string[] = [];
  for (const v of (raw ?? '').split(/[\s,]+/)) {
    if (!v) continue;
    const s = v.toLowerCase();
    if (!EMBED_SLUG_RE.test(s)) { problems.push(`"${v.slice(0, 40)}" is not a partner slug`); continue; }
    if (!slugs.includes(s)) slugs.push(s);
  }
  return { slugs, problems };
}

/** Short ids and creator addresses (compared lowercased); malformed entries are dropped and reported. */
export function parseExclude(raw: string | undefined): { exclude: EmbedExclude; problems: string[] } {
  const exclude: EmbedExclude = { ids: new Set(), creators: new Set() };
  const problems: string[] = [];
  for (const v of (raw ?? '').split(/[\s,]+/)) {
    if (!v) continue;
    const s = v.toLowerCase();
    if (ADDRESS_RE.test(s)) exclude.creators.add(s);
    else if (SHORT_ID_RE.test(s)) exclude.ids.add(s);
    else problems.push(`"${v.slice(0, 50)}" is neither a card short id nor an address`);
  }
  return { exclude, problems };
}

/** The CSP for /embed/*: the partners' origins, or 'none' when there are none. */
export function frameAncestors(partners: Map<string, string[]>): string {
  const all = [...new Set([...partners.values()].flat())];
  return `frame-ancestors ${all.length ? all.join(' ') : "'none'"}`;
}

let memo: { key: string; env: EmbedEnv } | null = null;

/**
 * Plain-http loopback partner origins (http://localhost, http://127.0.0.1) are for local testing
 * only: allowed outside production, or with JEBI_EMBED_ALLOW_LOOPBACK=true (dev only, for a local
 * `next start`; never set it on a deployed service).
 */
export function allowsLoopbackPartners(env: Record<string, string | undefined>): boolean {
  return env.NODE_ENV !== 'production' || env.JEBI_EMBED_ALLOW_LOOPBACK === 'true';
}

/** The embed variables, parsed once per distinct value (so a test can change them). */
export function embedEnv(env: Record<string, string | undefined> = process.env): EmbedEnv {
  const strict = !allowsLoopbackPartners(env);
  const open = env.JEBI_EMBED_OPEN === 'true';
  const key = JSON.stringify([env.JEBI_EMBED_PARTNERS ?? '', env.JEBI_EMBED_SPONSOR ?? '', env.JEBI_EMBED_EXCLUDE ?? '', strict, open]);
  if (memo?.key === key) return memo.env;
  const p = parsePartners(env.JEBI_EMBED_PARTNERS, strict);
  const s = parseSlugList(env.JEBI_EMBED_SPONSOR);
  const x = parseExclude(env.JEBI_EMBED_EXCLUDE);
  const problems = [
    ...p.problems.map((m) => `JEBI_EMBED_PARTNERS: ${m}`),
    ...s.problems.map((m) => `JEBI_EMBED_SPONSOR: ${m}`),
    ...x.problems.map((m) => `JEBI_EMBED_EXCLUDE: ${m}`),
  ];
  if (env.JEBI_EMBED_OPEN && !['true', 'false'].includes(env.JEBI_EMBED_OPEN)) problems.push('JEBI_EMBED_OPEN: not "true" or "false", open embeds stay off');
  if (problems.length && !env.VITEST) {
    console.warn(JSON.stringify({ ts: new Date().toISOString(), level: 'warn', event: 'config_problem', feature: 'embed', problems, framing: p.partners.size ? 'on' : 'off' }));
  }
  const out: EmbedEnv = { partners: p.partners, sponsor: s.slugs, exclude: x.exclude, open, loopback: !strict, problems };
  memo = { key, env: out };
  return out;
}

/**
 * The partner a frame load is attributed to, or null. Kept only when the slug is well formed and
 * configured, the browser says the document loads in an iframe, and the Referer's origin is one
 * of that partner's origins. Only the Referer origin is used, never its path.
 */
export function attributedPartner(
  input: { partner: string | null | undefined; fetchDest: string | null | undefined; referer: string | null | undefined },
  partners: Map<string, string[]>,
): string | null {
  const slug = input.partner;
  if (typeof slug !== 'string' || !EMBED_SLUG_RE.test(slug)) return null;
  const origins = partners.get(slug);
  if (!origins || input.fetchDest !== 'iframe' || !input.referer) return null;
  let origin: string;
  try {
    origin = new URL(input.referer).origin;
  } catch {
    return null;
  }
  return origins.includes(origin) ? slug : null;
}

/** The claim body's optional, self-reported `via`: "embed" or "embed:<slug>". */
export function isClaimVia(v: unknown): v is string {
  return typeof v === 'string' && VIA_RE.test(v);
}
