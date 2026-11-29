/**
 * The per-tweet popover (system "Rail"): one flat surface with a hairline ring, no drop shadow,
 * sentence-case rows, mono only for figures. Builds on PANEL_CSS primitives and UI_CSS components;
 * colours and motion only from theme.ts tokens.
 */
export const TWEET_CSS = `
.jt-pop { position: fixed; z-index: 2147483002; box-sizing: border-box; overflow-y: auto; overscroll-behavior: contain;
  background: var(--jebi-surface); color: var(--jebi-text); box-shadow: inset 0 0 0 1px var(--jebi-line-strong); border-radius: 16px;
  font: 400 14px/1.45 var(--jebi-font); padding: 4px 0 8px; -webkit-font-smoothing: antialiased;
  transform-origin: 16px 0; animation: jx-pop-in var(--jebi-dur-base) var(--jebi-ease) both; }
.jt-pop[data-side="above"] { transform-origin: 16px 100%; }
.jt-pop[data-leaving] { animation: jx-pop-out 140ms var(--jebi-ease) both; pointer-events: none; }
.jt-head { margin: 0; padding: 10px 16px 9px; font: 500 12.5px var(--jebi-mono); color: var(--jebi-faint); box-shadow: inset 0 -1px 0 var(--jebi-line); }
.jt-menu { list-style: none; margin: 0; padding: 4px 4px 0; }
.jt-item { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 8px; width: 100%; min-height: 40px; padding: 9px 12px;
  border-radius: 10px; cursor: pointer; font: 400 14.5px/1.3 var(--jebi-font); color: var(--jebi-text);
  transition: background-color var(--jebi-dur-fast) var(--jebi-ease); }
.jt-item:hover:not(:disabled), .jt-item:focus-visible { background: rgba(245, 242, 234, .08); }
.jt-item:active:not(:disabled) { background: rgba(245, 242, 234, .12); }
.jt-item:focus-visible { outline: 2px solid var(--jebi-focus); outline-offset: -2px; }
.jt-item:disabled { color: var(--jebi-faint); cursor: default; }
.jt-item .jx-ico { color: var(--jebi-faint); }
.jt-sep-top { box-shadow: inset 0 1px 0 var(--jebi-line); margin-top: 4px; padding-top: 4px; }
.jt-pad { padding: 0 12px 6px; margin: 0; }
.jt-section { padding: 12px 16px 6px; animation: jx-rise var(--jebi-dur-base) var(--jebi-ease) both; }
.jt-send-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
.jt-send-title { font-weight: 600; color: var(--jebi-text); font-size: 15px; }
.jt-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.jt-amount { all: unset; box-sizing: border-box; text-align: center; height: 36px; line-height: 36px; border-radius: 10px; cursor: pointer;
  box-shadow: inset 0 0 0 1px var(--jebi-line); background: var(--jebi-raised); color: var(--jebi-text);
  font: 500 12.5px var(--jebi-mono); font-variant-numeric: tabular-nums;
  transition: background-color var(--jebi-dur-fast) var(--jebi-ease), box-shadow var(--jebi-dur-fast) var(--jebi-ease), transform var(--jebi-dur-fast) var(--jebi-ease); }
.jt-amount:hover { box-shadow: inset 0 0 0 1px var(--jebi-line-strong); }
.jt-amount:active { transform: scale(.97); }
.jt-amount:focus-visible { outline: 2px solid var(--jebi-focus); outline-offset: 1px; }
.jt-amount[aria-pressed="true"] { background: var(--jebi-cream); box-shadow: none; color: var(--jebi-ink); }
.jt-amount--custom { margin-top: 6px; padding: 0 14px; font-family: var(--jebi-font); font-weight: 500; }
.jt-label { display: block; margin: 14px 0 6px; font-size: 13px; color: var(--jebi-muted); }
.jt-ok { display: flex; align-items: flex-start; gap: 8px; margin: 0; font-weight: 500; color: var(--jebi-text); }
.jt-ok .jx-ico { margin-top: 2px; color: var(--jebi-success); }
.jt-cards { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.jt-card { display: flex; gap: 10px; padding: 8px; border-radius: 12px; box-shadow: inset 0 0 0 1px var(--jebi-line); background: var(--jebi-raised);
  animation: jx-rise var(--jebi-dur-base) var(--jebi-ease) both; }
.jt-card__icon { width: 36px; height: 36px; border-radius: 8px; object-fit: cover; flex-shrink: 0; }
.jt-card__title { margin: 0; font-weight: 600; font-size: 13.5px; color: var(--jebi-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.jt-card__sub { margin: 2px 0 0; font-size: 12.5px; color: var(--jebi-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;
