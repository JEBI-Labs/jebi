/**
 * The extension's only colour definitions. Every surface we render on x.com (timeline cards,
 * the launcher, the panel) lives in a shadow root and pulls its colours from these custom
 * properties, so a later token swap is an edit to TOKENS and nothing else.
 *
 * The values are the dark set of design/tokens.css (system "Rail"): one warm near-black, cream
 * text, hairlines. Amber is the card's action, the seed and points earned; nothing else.
 */
export const TOKEN_VARS = `
  /* brand constants (design/tokens.css, system "Rail") */
  --jebi-ink: #0B0A08;
  --jebi-cream: #F5F2EA;
  --jebi-amber: #F0AE3C;
  --jebi-seal: #CF4A33;

  /* surfaces: three steps, no gradients */
  --jebi-bg: #0B0A08;
  --jebi-surface: #141210;
  --jebi-raised: #1D1A16;
  --jebi-border: #302B24;
  --jebi-border-strong: #4A4338;
  --jebi-line: rgba(245, 242, 234, .09);
  --jebi-line-strong: rgba(245, 242, 234, .2);

  /* motion (design/tokens.css) */
  --jebi-ease: cubic-bezier(.22, 1, .36, 1);
  --jebi-dur-fast: 120ms;
  --jebi-dur-base: 220ms;

  /* text */
  --jebi-text: #F5F2EA;
  --jebi-muted: #AEA696;
  --jebi-faint: #8A8273;

  /* states */
  --jebi-accent: var(--jebi-amber);
  --jebi-accent-contrast: #0B0A08;
  --jebi-success: #56C795;
  --jebi-success-bg: transparent;
  --jebi-success-border: #56C795;
  --jebi-warn: #F0AE3C;
  --jebi-warn-bg: #2E230E;
  --jebi-warn-border: transparent;
  --jebi-danger: #F0766A;
  --jebi-danger-bg: transparent;
  --jebi-focus: #F5F2EA;

  --jebi-font: "Geist", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  --jebi-mono: "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;

  /* the shared call card (packages/ui) reads these */
  --jebi-card-font: var(--jebi-font);
  --jebi-card-mono: var(--jebi-mono);
  --jebi-card-bg: var(--jebi-surface);
  --jebi-card-border: var(--jebi-line);
  --jebi-card-text: var(--jebi-text);
  --jebi-card-muted: var(--jebi-muted);
  --jebi-card-faint: var(--jebi-faint);
  --jebi-card-input-bg: var(--jebi-raised);
  --jebi-card-accent: var(--jebi-amber);
  --jebi-card-accent-contrast: var(--jebi-accent-contrast);
  --jebi-card-seed: var(--jebi-amber);
  --jebi-card-focus: var(--jebi-focus);
  --jebi-card-seal: var(--jebi-seal);
  --jebi-card-seal-contrast: #FFF4E6;
  --jebi-card-success: var(--jebi-success);
  --jebi-card-warning-text: var(--jebi-warn);
  --jebi-card-warning-bg: var(--jebi-warn-bg);
  --jebi-card-danger: var(--jebi-danger);
  --jebi-card-amber-text: var(--jebi-amber);
`;

/** The tokens for our shadow roots. Extension pages (the toolbar popup) put TOKEN_VARS under :root. */
export const TOKENS = `
:host {${TOKEN_VARS}}
`;

/**
 * Toolbar badge colours (amber on ink). The badge API takes a hex string or an RGBA array, not a
 * CSS colour, so these are plain hex constants kept in step with --jebi-amber / --jebi-ink by
 * hand; they are not derived from TOKEN_VARS, which may move to OKLCH.
 */
export const BADGE_BG = '#F0AE3C';
export const BADGE_TEXT = '#0B0A08';

/**
 * The points line under a card (pending / already credited / failed). Credited points show in
 * the card's own success row ("+10 MOI") and as a toast. Notices use the Callout (ui/kit.tsx).
 */
export const NOTICE_CSS = `
.jx-claim { margin: 8px 4px 0; font: 400 13px/1.4 var(--jebi-font); color: var(--jebi-muted); animation: jx-rise var(--jebi-dur-base) var(--jebi-ease) both; }
.jx-claim a { color: var(--jebi-text); text-decoration: underline; text-decoration-color: var(--jebi-line-strong); text-underline-offset: 3px; }
.jebi-bak__notice .jx-callout { background: var(--jebi-raised); }
/* The compact card at X's timeline width and in the 380px panel: titles stop at two lines. */
.jebi-bak--compact .jebi-bak__title { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.jx-panel .jebi-bak--compact .jebi-bak__title, .jt-pop .jebi-bak--compact .jebi-bak__title { font-size: 19px; line-height: 1.2; }
.jebi-bak__success .jebi-bak__hash { white-space: nowrap; }
.jebi-bak__notice .jx-callout--warn { background: var(--jebi-warn-bg); }
`;
