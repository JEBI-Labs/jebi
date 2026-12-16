/**
 * Shared component CSS for every shadow root we render on x.com: callouts, the Select menu,
 * toasts, skeletons, the pending strip, motion. Mirrors apps/web/src/app/globals.css; colours
 * and motion values come only from theme.ts tokens.
 */
export const UI_CSS = `
.jx-ico { display: block; flex: none; }
.jx-spin { display: inline-block; flex: none; width: 14px; height: 14px; border-radius: 50%;
  border: 1.5px solid var(--jebi-line-strong); border-top-color: var(--jebi-text); animation: jx-spin .8s linear infinite; }

/* Callout: an icon and words, never colour alone */
.jx-callout { display: flex; gap: 10px; align-items: flex-start; margin: 0; padding: 12px 14px; border-radius: 12px;
  background: var(--jebi-surface); box-shadow: inset 0 0 0 1px var(--jebi-line);
  font: 400 13.5px/20px var(--jebi-font); color: var(--jebi-muted); text-align: left; }
.jx-callout + .jx-callout { margin-top: 8px; }
.jx-callout > .jx-ico { margin-top: 2px; color: var(--jebi-faint); }
.jx-callout__body { flex: 1; min-width: 0; }
.jx-callout__title { margin: 0; font-weight: 500; color: var(--jebi-text); }
.jx-callout__text { margin: 2px 0 0; }
.jx-callout__text p { margin: 0; }
.jx-callout__text p + p { margin-top: 4px; }
.jx-callout__title + .jx-callout__text { margin-top: 2px; }
.jx-callout a { color: var(--jebi-text); text-decoration: underline; text-decoration-color: var(--jebi-line-strong); text-underline-offset: 3px; }
.jx-callout a:hover { text-decoration-color: var(--jebi-text); }
.jx-callout__links { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 6px 0 0; }
.jx-callout__links a { display: inline-flex; align-items: center; gap: 4px; }
.jx-callout__action { margin: 10px 0 0; }
.jx-callout__btn { display: inline-flex; align-items: center; height: 30px; padding: 0 10px; border: 0; border-radius: 10px;
  background: rgba(245, 242, 234, .08); box-shadow: inset 0 0 0 1px var(--jebi-line-strong); color: var(--jebi-text);
  font: 500 12.5px/1 var(--jebi-font); cursor: pointer; }
.jx-skip + .jx-callout, .jx-callout + .jx-skip { margin-top: 8px; }
.jx-callout__btn:hover { background: rgba(245, 242, 234, .12); }
.jx-callout--warn { background: var(--jebi-warn-bg); box-shadow: none; }
.jx-callout--warn > .jx-ico, .jx-callout--warn .jx-callout__title { color: var(--jebi-warn); }
.jx-callout--danger > .jx-ico, .jx-callout--danger .jx-callout__title { color: var(--jebi-danger); }
.jx-callout--success > .jx-ico { color: var(--jebi-success); }

/* Pending strip: the step that is waiting, and the transaction to watch */
.jx-pending { display: flex; align-items: center; gap: 8px; margin: 8px 0 0; padding: 10px 12px; border-radius: 12px;
  background: var(--jebi-raised); font: 400 13px/18px var(--jebi-font); color: var(--jebi-muted); }
.jx-pending > span:nth-child(2) { flex: 1; min-width: 0; }
.jx-hash { display: inline-flex; align-items: center; gap: 4px; font: 500 12.5px/18px var(--jebi-mono);
  font-variant-numeric: tabular-nums; color: var(--jebi-text); text-decoration: none; border-radius: 4px; }
.jx-hash:hover { text-decoration: underline; text-underline-offset: 3px; }

/* Select */
.jx-select { position: relative; min-width: 0; }
.jx-select__trigger { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; height: 42px;
  padding: 0 10px 0 12px; border: 0; border-radius: 12px; background: var(--jebi-raised); box-shadow: inset 0 0 0 1px var(--jebi-line);
  color: var(--jebi-text); font: 400 14px/1 var(--jebi-font); text-align: left; white-space: nowrap; cursor: pointer;
  transition: box-shadow var(--jebi-dur-fast) var(--jebi-ease); }
.jx-select__trigger:hover { box-shadow: inset 0 0 0 1px var(--jebi-line-strong); }
.jx-select__trigger[aria-expanded="true"] { box-shadow: inset 0 0 0 1px var(--jebi-focus); }
.jx-select__trigger[aria-invalid="true"] { box-shadow: inset 0 0 0 1px var(--jebi-danger); }
.jx-select__trigger[data-placeholder="true"] .jx-select__value { color: var(--jebi-faint); }
.jx-select__value { overflow: hidden; text-overflow: ellipsis; }
.jx-select__trigger .jx-ico { color: var(--jebi-faint); transition: transform var(--jebi-dur-base) var(--jebi-ease); }
.jx-select__trigger[aria-expanded="true"] .jx-ico { transform: rotate(180deg); }
.jx-menu { position: absolute; z-index: 5; left: 0; top: calc(100% + 6px); min-width: 100%; max-height: 260px; overflow-y: auto;
  overscroll-behavior: contain; padding: 6px; margin: 0; list-style: none; border-radius: 14px; background: var(--jebi-raised);
  box-shadow: inset 0 0 0 1px var(--jebi-line-strong); outline: none; transform-origin: 50% 0;
  animation: jx-menu-in var(--jebi-dur-base) var(--jebi-ease) both; }
.jx-menu[data-side="top"] { top: auto; bottom: calc(100% + 6px); transform-origin: 50% 100%; }
.jx-menu[data-closing="true"] { animation: jx-menu-out var(--jebi-dur-fast) var(--jebi-ease) both; }
.jx-menu__item { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 38px; padding: 8px 10px;
  border-radius: 9px; color: var(--jebi-muted); font: 400 14px/1.3 var(--jebi-font); cursor: pointer; }
.jx-menu__item .jx-ico { color: var(--jebi-text); opacity: 0; }
.jx-menu__item[aria-selected="true"] { color: var(--jebi-text); }
.jx-menu__item[aria-selected="true"] .jx-ico { opacity: 1; }
.jx-menu__item[data-active="true"] { background: rgba(245, 242, 234, .08); color: var(--jebi-text); }
.jx-menu:focus-visible { outline: none; }

/* Skeleton rows in the shape of a card row */
.jx-skel-row { display: flex; gap: 10px; padding: 10px; border-radius: 16px; box-shadow: inset 0 0 0 1px var(--jebi-line); background: var(--jebi-surface); }
.jx-skel-row--compact { padding: 8px; border-radius: 12px; }
.jx-skel-lines { flex: 1; display: flex; flex-direction: column; gap: 8px; padding-top: 4px; }
.jx-skel { position: relative; overflow: hidden; display: block; border-radius: 6px; background: var(--jebi-raised); }
.jx-skel::after { content: ""; position: absolute; inset: 0; transform: translateX(-100%);
  background: linear-gradient(90deg, transparent, rgba(245, 242, 234, .05), transparent); animation: jx-shimmer 1.6s ease-in-out infinite; }
.jx-skel--thumb { width: 40px; height: 40px; border-radius: 9px; flex: none; }
.jx-skel-row--compact .jx-skel--thumb { width: 32px; height: 32px; }
.jx-skel--line { height: 10px; }
.jx-skel--short { width: 38%; }

/* Toasts: one region, bottom left (X's own toasts and the launcher live bottom centre and right) */
.jx-toasts { position: fixed; z-index: 2147483003; left: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 8px;
  width: min(360px, calc(100vw - 32px)); pointer-events: none; }
.jx-toast { pointer-events: auto; display: flex; align-items: flex-start; gap: 12px; padding: 14px 12px 14px 16px; border-radius: 14px;
  background: var(--jebi-raised); box-shadow: inset 0 0 0 1px var(--jebi-line-strong);
  font: 400 14px/20px var(--jebi-font); color: var(--jebi-text); animation: jx-toast-in .32s var(--jebi-ease) both; }
.jx-toast[data-leaving="true"] { animation: jx-toast-out .2s var(--jebi-ease) both; }
.jx-toast > .jx-ico { margin-top: 2px; }
.jx-toast[data-tone="success"] > .jx-ico { color: var(--jebi-success); }
.jx-toast[data-tone="error"] > .jx-ico { color: var(--jebi-danger); }
.jx-toast[data-tone="points"] > .jx-ico { color: var(--jebi-amber); }
.jx-toast__body { flex: 1; min-width: 0; }
.jx-toast__title { margin: 0; font-weight: 500; }
.jx-toast__text { margin: 2px 0 0; color: var(--jebi-muted); }
.jx-points { font: 500 13px var(--jebi-mono); font-variant-numeric: tabular-nums; color: var(--jebi-amber); }
.jx-toast__close { flex: none; display: grid; place-items: center; width: 28px; height: 28px; margin: -4px -2px -4px 0; padding: 0; border: 0;
  border-radius: 8px; background: none; color: var(--jebi-faint); cursor: pointer; }
.jx-toast__close:hover { color: var(--jebi-text); background: rgba(245, 242, 234, .08); }
.jx-toast__close:focus-visible { outline: 2px solid var(--jebi-focus); outline-offset: 2px; }

@keyframes jx-spin { to { transform: rotate(360deg); } }
@keyframes jx-shimmer { to { transform: translateX(100%); } }
@keyframes jx-menu-in { from { opacity: 0; transform: translateY(-4px) scale(.98); } }
@keyframes jx-menu-out { to { opacity: 0; transform: translateY(-4px) scale(.98); } }
@keyframes jx-pop-in { from { opacity: 0; transform: translateY(-6px) scale(.98); } }
@keyframes jx-pop-out { to { opacity: 0; transform: translateY(-6px) scale(.98); } }
@keyframes jx-toast-in { from { opacity: 0; transform: translateY(12px); } }
@keyframes jx-toast-out { to { opacity: 0; transform: translateY(8px); } }
@keyframes jx-rise { from { opacity: 0; transform: translateY(6px); } }

/* Reduced motion: end states, no travel */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important;
    transition-duration: .01ms !important; scroll-behavior: auto !important; }
  .jx-skel::after { display: none; }
}
`;
