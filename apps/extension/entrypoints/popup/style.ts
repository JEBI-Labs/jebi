import { TOKEN_VARS } from '../x.content/theme';
import { UI_CSS } from '../x.content/ui/css';

/**
 * The popup's stylesheet: the theme tokens under :root (an extension page, not a shadow root),
 * the shared component CSS (Callout, skeleton) and the popup layout. Colours come only from the
 * tokens. Radii are concentric: the list is 14 with 6 px padding, so its rows are 8.
 */
const FONTS = `
@font-face { font-family: "Geist"; src: url("/fonts/geist-latin-wght-normal.woff2") format("woff2"); font-weight: 100 900; font-display: swap; }
@font-face { font-family: "Geist Mono"; src: url("/fonts/geist-mono-latin-wght-normal.woff2") format("woff2"); font-weight: 100 900; font-display: swap; }
`;

const LAYOUT = `
html, body { width: 360px; margin: 0; color-scheme: dark; background: var(--jebi-bg); }
body { font: 400 14px/20px var(--jebi-font); color: var(--jebi-text); -webkit-font-smoothing: antialiased; }
*, *::before, *::after { box-sizing: border-box; }

.jp { display: flex; flex-direction: column; max-height: 480px; }
.jp-head { display: flex; align-items: center; gap: 10px; padding: 14px 16px 12px; box-shadow: inset 0 -1px 0 var(--jebi-line); }
.jp-head .jx-ico, .jp-head svg { flex: none; }
.jp-title { flex: 1; min-width: 0; margin: 0; font: 600 14px/20px var(--jebi-font); letter-spacing: -.005em; color: var(--jebi-text); }
.jp-addr { font: 500 12px/18px var(--jebi-mono); font-variant-numeric: tabular-nums; color: var(--jebi-muted); }

.jp-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--jebi-line-strong) transparent; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.jp-label { display: flex; align-items: baseline; justify-content: space-between; padding: 0 4px; font: 500 12.5px/18px var(--jebi-font); color: var(--jebi-muted); }
.jp-label__count { font-variant-numeric: tabular-nums; color: var(--jebi-faint); }

.jp-list { list-style: none; margin: 0; padding: 6px; border-radius: 14px; background: var(--jebi-surface);
  box-shadow: inset 0 0 0 1px var(--jebi-line); display: flex; flex-direction: column; gap: 2px; }
.jp-row { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: 8px; color: inherit; text-decoration: none;
  transition: background-color var(--jebi-dur-fast) var(--jebi-ease); }
.jp-row:hover { background: var(--jebi-raised); }
.jp-row:focus-visible { outline: 2px solid var(--jebi-focus); outline-offset: -2px; background: var(--jebi-raised); }
.jp-row__main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.jp-row__title { display: flex; align-items: center; gap: 8px; min-width: 0; font: 500 14px/20px var(--jebi-font); color: var(--jebi-text); }
.jp-ellipsis { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.jp-time { flex: none; margin-left: 8px; font: 400 12px/20px var(--jebi-font); font-variant-numeric: tabular-nums; color: var(--jebi-faint); }
.jp-row__meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; font: 400 12.5px/18px var(--jebi-font); color: var(--jebi-muted); }
.jp-row__open { flex: none; color: var(--jebi-faint); transition: color var(--jebi-dur-fast) var(--jebi-ease); }
.jp-row:hover .jp-row__open { color: var(--jebi-text); }
.jp-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--jebi-amber); }
.jp-dot--off { background: transparent; }
.jp-moi { font: 500 12px var(--jebi-mono); font-variant-numeric: tabular-nums; color: var(--jebi-amber); }
.jp-row__meta .jp-ellipsis { flex: 0 1 auto; }
.jp-tag { flex: none; padding: 0 6px; border-radius: 6px; font: 500 11.5px/18px var(--jebi-font);
  color: var(--jebi-text); background: var(--jebi-raised); box-shadow: inset 0 0 0 1px var(--jebi-line); }
.jp-note { margin: 0; padding: 0 4px; font: 400 12px/18px var(--jebi-font); color: var(--jebi-faint); }
.jp-empty { margin: 0; padding: 20px 12px; border-radius: 14px; background: var(--jebi-surface); box-shadow: inset 0 0 0 1px var(--jebi-line);
  color: var(--jebi-muted); text-align: center; text-wrap: pretty; }

.jp-message { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; padding: 16px; border-radius: 14px;
  background: var(--jebi-surface); box-shadow: inset 0 0 0 1px var(--jebi-line); }
.jp-message p { margin: 0; color: var(--jebi-muted); text-wrap: pretty; }

.jp-foot { display: flex; gap: 8px; padding: 10px 12px 12px; box-shadow: inset 0 1px 0 var(--jebi-line); background: var(--jebi-bg); }
.jp-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 12px; border: 0; border-radius: 10px;
  background: var(--jebi-surface); box-shadow: inset 0 0 0 1px var(--jebi-line-strong); color: var(--jebi-text);
  font: 500 13px var(--jebi-font); text-decoration: none; white-space: nowrap; cursor: pointer;
  transition: background-color var(--jebi-dur-fast) var(--jebi-ease), transform var(--jebi-dur-fast) var(--jebi-ease); }
.jp-btn:hover:not(:disabled) { background: var(--jebi-raised); }
.jp-btn:active:not(:disabled) { transform: scale(.98); }
.jp-btn:disabled { opacity: .45; cursor: default; }
.jp-btn:focus-visible { outline: 2px solid var(--jebi-focus); outline-offset: 2px; }
.jp-btn--primary { background: var(--jebi-cream); box-shadow: none; color: var(--jebi-ink); }
.jp-btn--primary:hover:not(:disabled) { background: var(--jebi-text); }
.jp-btn--ghost { background: none; box-shadow: none; color: var(--jebi-muted); margin-left: auto; }
.jp-btn--ghost:hover:not(:disabled) { color: var(--jebi-text); background: var(--jebi-surface); }

/* Skeleton rows in the list's shape: radius 8 inside the 14 px list, no border of their own */
.jx-skel-row--popup { padding: 10px; border-radius: 8px; box-shadow: none; background: transparent; }
.jx-skel-row--popup .jx-skel-lines { padding-top: 0; }

.jp-body .jx-callout { padding: 10px 12px; }
`;

export const POPUP_CSS = `${FONTS}\n:root {${TOKEN_VARS}}\n${UI_CSS}\n${LAYOUT}`;
