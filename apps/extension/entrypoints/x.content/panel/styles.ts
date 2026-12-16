/**
 * Layout and components of the launcher, the panel and their primitives (system "Rail",
 * design/README.md): flat surfaces, hairlines drawn as inset rings, no drop shadows, sentence case,
 * meta as one muted line, amber only for the card action and points. Colours and motion come only
 * from theme.ts tokens.
 */
export const PANEL_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.jx-root { font: 400 14px/1.45 var(--jebi-font); color: var(--jebi-text); -webkit-font-smoothing: antialiased; }
.jx-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
:focus-visible { outline: 2px solid var(--jebi-focus); outline-offset: 2px; }

/* launcher: round, ink, the bare tag. Sits beside X's own bottom-right buttons (to their left), not stacked on them. */
.jx-launcher { position: fixed; right: 92px; bottom: 22px; z-index: 2147483000; width: 52px; height: 52px; padding: 0;
  border: 0; border-radius: 50%; background: var(--jebi-ink); box-shadow: inset 0 0 0 1px var(--jebi-line-strong);
  cursor: pointer; display: grid; place-items: center;
  transition: transform var(--jebi-dur-fast) var(--jebi-ease), box-shadow var(--jebi-dur-fast) var(--jebi-ease); }
.jx-launcher:hover { box-shadow: inset 0 0 0 1px var(--jebi-cream); }
.jx-launcher:active { transform: scale(.96); }
.jx-launcher[aria-expanded="true"] { box-shadow: inset 0 0 0 1px var(--jebi-cream); }
.jx-launcher svg { display: block; }

/* panel: a card-sized window over X's right column, above the launcher */
.jx-panel { position: fixed; top: 64px; right: 16px; z-index: 2147483001; width: 380px; max-width: calc(100vw - 32px);
  height: min(660px, calc(100vh - 64px - 152px)); min-height: 280px;
  display: flex; flex-direction: column; background: var(--jebi-surface); box-shadow: inset 0 0 0 1px var(--jebi-line-strong);
  border-radius: 24px; overflow: hidden; transform-origin: 100% 100%;
  animation: jx-pop-in var(--jebi-dur-base) var(--jebi-ease) both; }
.jx-panel[data-leaving] { animation: jx-pop-out 160ms var(--jebi-ease) both; }
.jx-head { display: flex; align-items: center; gap: 10px; padding: 14px 12px 12px 18px; box-shadow: inset 0 -1px 0 var(--jebi-line); }
.jx-head__title { flex: 1; min-width: 0; }
.jx-head__name { display: flex; align-items: center; gap: 10px; }
.jx-head__name svg { display: block; }
.jx-head__net { font-size: 13px; color: var(--jebi-faint); }
.jx-head__sub { margin-top: 4px; font: 400 12.5px/1.3 var(--jebi-font); color: var(--jebi-muted); }
.jx-tabs { display: flex; gap: 2px; padding: 0 10px; box-shadow: inset 0 -1px 0 var(--jebi-line); }
.jx-tab { position: relative; flex: 1; height: 42px; padding: 0 4px; border: 0; background: none; border-radius: 10px 10px 0 0;
  color: var(--jebi-faint); font: 400 14px var(--jebi-font); cursor: pointer; transition: color var(--jebi-dur-base) var(--jebi-ease); }
.jx-tab:hover { color: var(--jebi-muted); }
.jx-tab[aria-selected="true"] { color: var(--jebi-text); }
.jx-tab::after { content: ""; position: absolute; left: 18%; right: 18%; bottom: 0; height: 2px; border-radius: 1px; background: var(--jebi-text);
  transform: scaleX(0); transition: transform var(--jebi-dur-base) var(--jebi-ease); }
.jx-tab[aria-selected="true"]::after { transform: scaleX(1); }
.jx-tab:focus-visible { outline-offset: -2px; }
.jx-body { flex: 1; min-height: 0; overflow-y: auto; padding: 16px; overscroll-behavior: contain;
  animation: jx-rise var(--jebi-dur-base) var(--jebi-ease) both; }
.jx-body::-webkit-scrollbar { width: 8px; }
.jx-body::-webkit-scrollbar-thumb { background: var(--jebi-border); border-radius: 4px; }

/* buttons: light (page primary), quiet (translucent + hairline), ghost. Amber is the card's own. */
.jx-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 36px; padding: 0 12px;
  border: 0; border-radius: 12px; background: rgba(245, 242, 234, .06); box-shadow: inset 0 0 0 1px var(--jebi-line-strong);
  color: var(--jebi-text); font: 500 13px var(--jebi-font); cursor: pointer; text-decoration: none; white-space: nowrap;
  transition: background-color var(--jebi-dur-fast) var(--jebi-ease), transform var(--jebi-dur-fast) var(--jebi-ease), box-shadow var(--jebi-dur-fast) var(--jebi-ease); }
.jx-btn:hover:not(:disabled) { background: rgba(245, 242, 234, .12); }
.jx-btn:active:not(:disabled) { transform: scale(.98); }
.jx-btn:disabled { opacity: .45; cursor: default; }
.jx-btn--primary { background: var(--jebi-cream); box-shadow: none; color: var(--jebi-ink); }
.jx-btn--primary:hover:not(:disabled) { background: #FFFFFF; }
.jx-btn--ghost { background: none; box-shadow: none; color: var(--jebi-muted); }
.jx-btn--ghost:hover:not(:disabled) { color: var(--jebi-text); background: rgba(245, 242, 234, .08); }
.jx-btn--sm { height: 30px; padding: 0 10px; font-size: 12.5px; border-radius: 10px; }
.jx-btn--block { width: 100%; height: 44px; border-radius: 12px; font-size: 14px; }
.jx-icon-btn { width: 32px; height: 32px; padding: 0; border: 0; border-radius: 10px; background: none; color: var(--jebi-muted);
  cursor: pointer; display: grid; place-items: center; transition: color var(--jebi-dur-fast) var(--jebi-ease), background-color var(--jebi-dur-fast) var(--jebi-ease); }
.jx-icon-btn:hover:not(:disabled) { color: var(--jebi-text); background: rgba(245, 242, 234, .08); }
.jx-icon-btn:disabled { opacity: .35; cursor: default; }

/* fields */
.jx-input, .jx-textarea { width: 100%; height: 42px; padding: 0 12px; border: 0; border-radius: 12px; background: var(--jebi-raised);
  box-shadow: inset 0 0 0 1px var(--jebi-line); color: var(--jebi-text); font: 400 14px var(--jebi-font);
  transition: box-shadow var(--jebi-dur-fast) var(--jebi-ease); }
.jx-textarea { height: auto; min-height: 64px; padding: 10px 12px; line-height: 1.45; resize: vertical; }
.jx-input::placeholder, .jx-textarea::placeholder { color: var(--jebi-faint); }
.jx-input:hover, .jx-textarea:hover { box-shadow: inset 0 0 0 1px var(--jebi-line-strong); }
.jx-input:focus, .jx-textarea:focus { outline: none; box-shadow: inset 0 0 0 1px var(--jebi-focus); }
.jx-input[aria-invalid="true"], .jx-textarea[aria-invalid="true"] { box-shadow: inset 0 0 0 1px var(--jebi-danger); }
.jx-input:disabled, .jx-textarea:disabled { opacity: .6; }
.jx-mono { font-family: var(--jebi-mono); font-size: 13px; font-variant-numeric: tabular-nums; }
.jx-label { display: block; margin-bottom: 6px; font-size: 13px; color: var(--jebi-muted); }
.jx-label span { color: var(--jebi-faint); }
.jx-msg { margin: 6px 0 0; font-size: 12.5px; line-height: 1.4; color: var(--jebi-faint); }
.jx-msg--err { color: var(--jebi-danger); }
.jx-field + .jx-field { margin-top: 14px; }

/* layout */
.jx-row { display: flex; gap: 8px; align-items: center; }
.jx-row--wrap { flex-wrap: wrap; }
.jx-grow { flex: 1; min-width: 0; }
.jx-muted { color: var(--jebi-muted); }
.jx-small { font-size: 12.5px; }
.jx-h { margin: 0 0 8px; font-size: 14px; font-weight: 600; color: var(--jebi-text); }
.jx-section + .jx-section { margin-top: 20px; }
.jx-box { padding: 14px; border-radius: 16px; box-shadow: inset 0 0 0 1px var(--jebi-line); background: var(--jebi-surface); }
.jx-box + .jx-box, .jx-box + .jx-callout, .jx-callout + .jx-box { margin-top: 10px; }
/* meta: one line of plain muted text, separated by middots — never pills */
.jx-chip { display: inline; font-size: 12.5px; color: var(--jebi-faint); white-space: nowrap; }
.jx-chip--ok { color: var(--jebi-muted); }
.jx-chip--partner { display: inline-flex; align-items: center; gap: 5px; color: var(--jebi-text); vertical-align: middle; }
.jx-chip--warn { color: var(--jebi-warn); }
.jx-chip--accent { color: var(--jebi-muted); }
.jx-chips { display: flex; flex-wrap: wrap; gap: 2px 0; margin-top: 4px; font-size: 12.5px; line-height: 1.5; }
.jx-chips > * + *::before { content: "·"; margin: 0 6px; color: var(--jebi-faint); }
.jx-empty { padding: 28px 8px; text-align: center; color: var(--jebi-muted); font-size: 13.5px; }
.jx-error { color: var(--jebi-danger); }
.jx-link { color: var(--jebi-text); text-decoration: underline; text-decoration-color: var(--jebi-line-strong); text-underline-offset: 3px;
  background: none; border: 0; padding: 0; font: inherit; cursor: pointer; transition: text-decoration-color var(--jebi-dur-fast) var(--jebi-ease); }
.jx-link:hover { text-decoration-color: var(--jebi-text); }
.jx-sep { height: 1px; background: var(--jebi-line); margin: 14px 0; border: 0; }

/* lists */
.jx-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.jx-list > li { animation: jx-rise var(--jebi-dur-base) var(--jebi-ease) both; }
.jx-item { display: flex; gap: 12px; padding: 10px; border-radius: 16px; box-shadow: inset 0 0 0 1px var(--jebi-line); background: var(--jebi-surface);
  transition: background-color var(--jebi-dur-fast) var(--jebi-ease), box-shadow var(--jebi-dur-fast) var(--jebi-ease); }
.jx-item--click { cursor: pointer; }
.jx-item--click:hover { background: var(--jebi-raised); box-shadow: inset 0 0 0 1px var(--jebi-line-strong); }
.jx-item--click:active { transform: scale(.995); }
.jx-item__icon { width: 44px; height: 44px; border-radius: 10px; object-fit: cover; flex-shrink: 0; background: var(--jebi-raised); }
.jx-item__title { margin: 0; font-weight: 600; color: var(--jebi-text); font-size: 14px; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.jx-item__sub { margin: 2px 0 0; font-size: 13px; color: var(--jebi-muted); overflow: hidden; text-overflow: ellipsis;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
/* Compose's block shelf: compact rows (title, one-line description, one meta line) and project filters */
.jx-filters { display: flex; gap: 6px; margin: 10px -2px 0; padding: 2px; overflow-x: auto; scrollbar-width: none; }
.jx-filters::-webkit-scrollbar { display: none; }
.jx-filter { all: unset; box-sizing: border-box; flex: none; display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 11px;
  border-radius: 999px; box-shadow: inset 0 0 0 1px var(--jebi-line); color: var(--jebi-muted); font-size: 12.5px; white-space: nowrap; cursor: pointer;
  transition: background-color var(--jebi-dur-fast, .12s) var(--jebi-ease), box-shadow var(--jebi-dur-fast, .12s) var(--jebi-ease); }
.jx-filter span { color: var(--jebi-faint); font-variant-numeric: tabular-nums; }
.jx-filter:hover:not(:disabled) { box-shadow: inset 0 0 0 1px var(--jebi-line-strong); color: var(--jebi-text); }
.jx-filter[aria-pressed="true"] { background: rgba(245, 242, 234, .12); box-shadow: inset 0 0 0 1px rgba(245, 242, 234, .45); color: var(--jebi-text); }
.jx-filter:focus-visible { outline: 2px solid var(--jebi-focus); outline-offset: 2px; }
.jx-filter:disabled { opacity: .45; cursor: default; }
.jx-list--blocks { gap: 6px; }
.jx-block { align-items: center; padding: 8px 10px; min-height: 64px; }
.jx-block__desc { margin: 1px 0 0; font-size: 12.5px; line-height: 17px; color: var(--jebi-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.jx-block:focus-within .jx-block__desc { white-space: normal; }
.jx-block__meta { margin: 2px 0 0; font-size: 11.5px; line-height: 15px; color: var(--jebi-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.jx-block__add { min-width: 64px; justify-content: center; }
.jx-item__actions { display: flex; gap: 6px; margin-top: 10px; }
.jx-item__open { all: unset; display: block; cursor: pointer; border-radius: 6px; min-width: 0; max-width: 100%; }
.jx-item__open:focus-visible { outline: 2px solid var(--jebi-focus); outline-offset: 2px; }
.jx-stat { display: flex; flex-direction: column; gap: 4px; }
.jx-stat__value { font: 500 30px/1 var(--jebi-mono); font-variant-numeric: tabular-nums; color: var(--jebi-text); letter-spacing: -.03em; }
.jx-stat__label { font-size: 13px; color: var(--jebi-muted); }

/* compose */
.jx-stages { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.jx-stage { display: flex; align-items: center; gap: 10px; padding: 6px 6px 6px 10px; border-radius: 12px; background: var(--jebi-raised);
  animation: jx-rise var(--jebi-dur-base) var(--jebi-ease) both; }
.jx-stage__n { width: 22px; height: 22px; border-radius: 999px; display: grid; place-items: center; flex-shrink: 0;
  box-shadow: inset 0 0 0 1px var(--jebi-line-strong); color: var(--jebi-text); font: 500 11.5px var(--jebi-mono); }
.jx-presets { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.jx-preset { all: unset; box-sizing: border-box; padding: 10px; border-radius: 12px; box-shadow: inset 0 0 0 1px var(--jebi-line);
  background: var(--jebi-surface); cursor: pointer; font: 400 12.5px/1.35 var(--jebi-font); color: var(--jebi-muted);
  transition: background-color var(--jebi-dur-fast) var(--jebi-ease), box-shadow var(--jebi-dur-fast) var(--jebi-ease), transform var(--jebi-dur-fast) var(--jebi-ease); }
.jx-preset strong { display: block; color: var(--jebi-text); font-size: 13.5px; font-weight: 500; margin-bottom: 2px; }
.jx-preset:hover { background: var(--jebi-raised); box-shadow: inset 0 0 0 1px var(--jebi-line-strong); }
.jx-preset:active { transform: scale(.98); }
.jx-preset:focus-visible { outline: 2px solid var(--jebi-focus); outline-offset: 2px; }
.jx-pics-field { border: 0; margin: 0; padding: 0; min-width: 0; }
.jx-pics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.jx-pic { position: relative; display: block; aspect-ratio: 4 / 3; border-radius: 8px; overflow: hidden; cursor: pointer; box-shadow: inset 0 0 0 1px var(--jebi-line); opacity: .72; transition: opacity .12s, box-shadow .12s; }
.jx-pic:hover { opacity: 1; }
.jx-pic img { display: block; width: 100%; height: 100%; object-fit: cover; }
.jx-pic__default { display: grid; place-items: center; width: 100%; height: 100%; background: var(--jebi-surface-2); color: var(--jebi-text-2); font-size: 12px; }
.jx-pic:has(input:checked) { opacity: 1; box-shadow: 0 0 0 2px var(--jebi-text); }
.jx-pic:has(input:focus-visible) { outline: 2px solid var(--jebi-focus); outline-offset: 2px; }
.jx-amounts { display: flex; gap: 6px; flex-wrap: wrap; }
.jx-amount { font-family: var(--jebi-mono); font-variant-numeric: tabular-nums; }
.jx-amount[aria-pressed="true"] { background: var(--jebi-cream); box-shadow: none; color: var(--jebi-ink); }
.jx-earn { margin: 0; padding-left: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--jebi-muted); }
.jx-earn strong { font-weight: 500; color: var(--jebi-text); }
.jx-earn .jx-points { margin-right: 4px; }
.jx-url { padding: 10px 12px; border-radius: 12px; background: var(--jebi-raised); font: 500 13px/1.4 var(--jebi-mono);
  word-break: break-all; color: var(--jebi-text); }
.jx-events { list-style: none; margin: 0; padding: 0; }
.jx-event { display: flex; justify-content: space-between; gap: 8px; padding: 10px 0; box-shadow: inset 0 -1px 0 var(--jebi-line); font-size: 13.5px; }
.jx-event:last-child { box-shadow: none; }
.jx-event__pts { font: 500 13px var(--jebi-mono); font-variant-numeric: tabular-nums; color: var(--jebi-amber); white-space: nowrap; }
.jx-dot { display: inline-block; width: 8px; height: 8px; border-radius: 999px; background: var(--jebi-faint); flex: none; }
.jx-dot--on { background: var(--jebi-success); }
`;
