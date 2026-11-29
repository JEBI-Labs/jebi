// JEBI short ids are exactly 8 lowercase alphanumerics (see the web app's nanoid alphabet).
const SHORT_ID = '[0-9a-z]{8}';

/**
 * Pull a JEBI short id out of a piece of text — typically the *display* text of an
 * anchor in the X timeline, which X truncates with a trailing ellipsis ("…").
 *
 * A truncated link must not match: `jebi.link/b/ab12…` could expand to any id, so we
 * refuse to guess. The negative lookahead rejects both "more id characters follow"
 * (which would mean we only captured a prefix) and "an ellipsis follows".
 */
export function extractShortId(text: string, hosts: string[]): string | null {
  for (const host of hosts) {
    const esc = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // The lookbehind anchors the host's left edge, so `jebi.app` cannot match inside
    // `evil-jebi.app` (and `www.jebi.app` is matched by its own entry, not by `jebi.app`).
    const m = text.match(new RegExp(`(?<![0-9A-Za-z.-])${esc}/b/(${SHORT_ID})(?![0-9a-z…])`));
    if (m) return m[1];
  }
  return null;
}

/** X wraps every outbound link in a t.co redirect; those need resolving before matching. */
export const isTcoHref = (href: string) => /^https?:\/\/t\.co\//.test(href);

/**
 * Does this anchor display text plausibly point at one of our hosts?
 *
 * X truncates display URLs with a trailing ellipsis, which can cut a long host
 * mid-way (e.g. "fish-surrounded-anybody-w…" for a tunnel domain). When the full
 * host is not visible, fall back to prefix matching: the visible text before the
 * ellipsis must be a prefix of a configured host. The 10-char minimum keeps short,
 * ambiguous prefixes from triggering t.co resolution on unrelated links.
 */
export function textMentionsHost(text: string, hosts: string[]): boolean {
  if (hosts.some((host) => text.includes(host))) return true;
  const cut = text.indexOf('…');
  if (cut === -1) return false;
  const prefix = text.slice(0, cut).replace(/^https?:\/\//, '');
  return prefix.length >= 10 && hosts.some((host) => host.startsWith(prefix));
}
