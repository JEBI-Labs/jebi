// Self-contained CSS for the JEBI call card — direction A "Full bleed"
// (design/card-variations/index.html, class `.a`): the photograph is the card, the text sits on a
// bottom scrim, and one off-white pill carries the action and its cost.
//
// Injected via an inline <style> tag so the component renders the same on the card site and
// inside the Shadow DOM the extension mounts into the X timeline (no external stylesheet, no
// Tailwind, no global selectors that could leak in or out).
//
// The card is always dark, because its ground is a photograph on black lacquer. Hosts may set
// --jebi-card-font / -display / -mono and the role colours below; everything has a Rail fallback.
export const CSS = `
.jebi-bak {
  all: initial;
  --jc-ink: #0B0A08;
  --jc-text: #F5F2EA;
  --jc-text-2: #AEA696;
  --jc-text-3: #8A8273;
  --jc-frost: rgba(20, 18, 16, .55);
  --jc-frost-line: rgba(245, 242, 234, .14);
  --jc-seed: var(--jebi-card-seed, #F0AE3C);
  --jc-tag: #F5F2EA;
  --jc-seal: var(--jebi-card-seal, #CF4A33);
  --jc-on-seal: var(--jebi-card-seal-contrast, #FFF4E6);
  --jc-success: var(--jebi-card-success, #56C795);
  --jc-warning: var(--jebi-card-warning-text, #F0AE3C);
  --jc-danger: var(--jebi-card-danger, #F0766A);
  --jc-focus: #F5F2EA;
  --jc-sans: var(--jebi-card-font, "Geist", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif);
  --jc-display: var(--jebi-card-display, var(--jc-sans));
  --jc-mono: var(--jebi-card-mono, "Geist Mono", ui-monospace, "SF Mono", Menlo, monospace);
  --jc-ease: cubic-bezier(.22, 1, .36, 1);
  box-sizing: border-box;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  width: 100%;
  max-width: 500px;
  min-height: 472px;
  padding: 16px;
  border-radius: var(--jebi-card-radius, 28px);
  background-color: var(--jc-ink);
  box-shadow: inset 0 0 0 1px rgba(245, 242, 234, .1);
  color: var(--jc-text);
  font: 400 15px/1.45 var(--jc-sans);
  -webkit-font-smoothing: antialiased;
  text-align: left;
}
.jebi-bak *, .jebi-bak *::before, .jebi-bak *::after { box-sizing: border-box; }
.jebi-bak > style { display: none; }
.jebi-bak--fill { height: 100%; min-height: 0; }
.jebi-bak--fill .jebi-bak__bottom { margin-top: 0; }
.jebi-bak--warn { box-shadow: inset 0 0 0 1px rgba(240, 174, 60, .55); }

/* the photograph is the card */
.jebi-bak__ph {
  position: absolute;
  left: 0;
  top: 0;
  z-index: -2;
  display: block;
  width: 100%;
  /* keep the subject above the text block instead of behind it */
  height: calc(100% - 120px);
  max-height: 460px;
  object-fit: cover;
  /* the embedded thumbnail behind it, in the same box and framing (BakCard) */
  background-position: center;
  background-size: cover;
  background-repeat: no-repeat;
  /* its lower edge melts into the ink ground, so a card stretched taller than the photograph
     shows one picture fading into the text block, never a hard edge */
  -webkit-mask-image: linear-gradient(180deg, #000 calc(100% - 96px), transparent);
  mask-image: linear-gradient(180deg, #000 calc(100% - 96px), transparent);
  -webkit-user-drag: none;
  user-select: none;
}
/* top scrim, so the frosted pill and the open button always read */
.jebi-bak::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 110px;
  z-index: -1;
  background: linear-gradient(180deg, rgba(11, 10, 8, .55), rgba(11, 10, 8, 0));
  pointer-events: none;
}
/* the hairline sits above the photograph */
.jebi-bak::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 3;
  border-radius: inherit;
  box-shadow: inherit;
  pointer-events: none;
}

/* top row: frosted kind pill, frosted open button */
.jebi-bak__top { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 36px; }
.jebi-bak__pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 12px 0 10px;
  border-radius: 999px;
  background: var(--jc-frost);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
  box-shadow: inset 0 0 0 1px var(--jc-frost-line);
  font: 500 13px/1 var(--jc-sans);
  color: var(--jc-text);
  white-space: nowrap;
}
.jebi-bak__kind-step { font: inherit; font-weight: 400; color: var(--jc-text-2); font-variant-numeric: tabular-nums; }
.jebi-bak__tag { display: block; flex: none; width: 26px; height: 13px; overflow: visible; }
.jebi-bak__lamp { fill: transparent; transition: fill .22s var(--jc-ease); transform-box: fill-box; transform-origin: center; }
.jebi-bak[data-lamp="lit"] .jebi-bak__lamp { fill: var(--jc-seed); }
.jebi-bak[data-lamp="done"] .jebi-bak__lamp { fill: var(--jc-success); animation: jebi-bak-seed .7s var(--jc-ease) both; }
.jebi-bak__open {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  margin-left: auto;
  border: 0;
  border-radius: 50%;
  color: var(--jc-text);
  background: var(--jc-frost);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
  box-shadow: inset 0 0 0 1px var(--jc-frost-line);
  cursor: pointer;
  text-decoration: none;
  transition: background-color .12s var(--jc-ease), transform .12s var(--jc-ease);
}
/* a 44px touch target around the 36px disc */
.jebi-bak__open::after { content: ""; position: absolute; width: 44px; height: 44px; }
.jebi-bak__open { position: relative; }
.jebi-bak__open:hover { background: rgba(20, 18, 16, .8); }
.jebi-bak__open:active { transform: scale(.94); }
.jebi-bak__ico { display: block; flex: none; }

/* text on the bottom scrim: the scrim belongs to the text block, so it grows with it */
.jebi-bak__bottom {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  margin: 56px -16px -16px;
  padding: 132px 16px 16px;
  background: linear-gradient(180deg, rgba(11, 10, 8, 0) 0, rgba(11, 10, 8, .62) 84px, rgba(11, 10, 8, .92) 132px, var(--jc-ink) 190px);
}
.jebi-bak__title {
  margin: 0 0 8px;
  font: 600 27px/1.08 var(--jc-display);
  letter-spacing: -.025em;
  color: var(--jc-text);
  text-wrap: balance;
  word-break: keep-all;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.jebi-bak--detail .jebi-bak__title { -webkit-line-clamp: 4; }
/* the detail view lists every stage, so the photograph gets its own room above the text */
.jebi-bak--detail.jebi-bak--full .jebi-bak__bottom { margin-top: 132px; }
.jebi-bak--detail .jebi-bak__steps { display: none; }
.jebi-bak__description {
  margin: 0 0 12px;
  font-size: 14px;
  line-height: 1.45;
  color: rgba(245, 242, 234, .74);
  word-break: keep-all;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.jebi-bak--detail .jebi-bak__description { display: block; overflow: visible; }
.jebi-bak__metaline {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 7px;
  margin: 0 0 16px;
  font-size: 13px;
  line-height: 16px;
  color: var(--jc-text-2);
}
.jebi-bak__dot { opacity: .5; }
.jebi-bak__badge { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
.jebi-bak__partner { color: var(--jc-text); }
.jebi-bak__seal { display: block; flex: none; }
.jebi-bak__strong { font-weight: 500; color: var(--jc-text); }
.jebi-bak__icon { width: 16px; height: 16px; border-radius: 4px; object-fit: cover; display: block; }
.jebi-bak__creator { font-family: var(--jc-mono); font-size: 12.5px; font-variant-numeric: tabular-nums; }
.jebi-bak__warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0 0 8px;
  font-size: 13px;
  line-height: 18px;
  color: var(--jc-warning);
}
.jebi-bak__warning .jebi-bak__ico { margin-top: 1px; }
.jebi-bak__stats { margin: -8px 0 16px; font-size: 13px; line-height: 18px; color: var(--jc-text-2); }
.jebi-bak__stat { white-space: nowrap; }
.jebi-bak__stat-value { font-family: var(--jc-mono); font-variant-numeric: tabular-nums; color: var(--jc-text); }

/* chain call: one thin segment per step, current and finished lit */
.jebi-bak__steps { display: flex; gap: 5px; margin: 0 0 14px; }
.jebi-bak__steps i { display: block; flex: 1; height: 3px; border-radius: 2px; background: rgba(245, 242, 234, .22); transition: background-color .3s var(--jc-ease); }
.jebi-bak__steps i[data-on] { background: var(--jc-seed); }

/* detail view (the card's own page): the dense stage list */
.jebi-bak__stages {
  list-style: none;
  margin: 0 0 14px;
  padding: 0;
  border-radius: 18px;
  background: var(--jc-frost);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
  box-shadow: inset 0 0 0 1px var(--jc-frost-line);
  overflow: hidden;
}
.jebi-bak__stage {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 14px 11px 12px;
  font-size: 14px;
  color: var(--jc-text-2);
  transition: background-color .22s var(--jc-ease), color .22s var(--jc-ease);
}
.jebi-bak__stage + .jebi-bak__stage { box-shadow: inset 0 1px 0 rgba(245, 242, 234, .1); }
.jebi-bak__stage-dot {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: rgba(245, 242, 234, .1);
  color: var(--jc-text-2);
  font: 500 12px/1 var(--jc-mono);
  transition: background-color .22s var(--jc-ease), color .22s var(--jc-ease);
}
.jebi-bak__stage-text { display: flex; flex-direction: column; flex: 1; min-width: 0; gap: 2px; }
.jebi-bak__stage-label { font-weight: 500; color: var(--jc-text); overflow-wrap: anywhere; }
.jebi-bak__stage-sub { font-size: 12px; color: var(--jc-text-3); }
.jebi-bak__stage-status { display: inline-flex; align-items: center; gap: 6px; flex: none; font-size: 12px; color: var(--jc-text-3); white-space: nowrap; }
.jebi-bak__stage-status--warn { color: var(--jc-warning); }
.jebi-bak__stage--current { background: rgba(245, 242, 234, .07); }
.jebi-bak__stage--current .jebi-bak__stage-dot { background: var(--jc-text); color: var(--jc-ink); }
.jebi-bak__stage--current .jebi-bak__stage-status { color: var(--jc-text-2); }
.jebi-bak__stage--done .jebi-bak__stage-status { color: var(--jc-success); }
.jebi-bak__stage--done .jebi-bak__stage-status .jebi-bak__ico { animation: jebi-bak-pop .3s var(--jc-ease) both; }
.jebi-bak__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

/* inputs sit above the pill but below it in rank: lower, squarer, named by a label above */
.jebi-bak__inputs { display: flex; flex-direction: column; gap: 10px; margin-bottom: 12px; }
.jebi-bak__input-group { display: flex; flex-direction: column; gap: 6px; }
.jebi-bak__input-label { padding: 0 2px; font-size: 12.5px; line-height: 16px; color: var(--jc-text-2); }
.jebi-bak__field { display: flex; flex-direction: column; gap: 6px; }
.jebi-bak__field-label { padding: 0 2px; font-size: 12.5px; line-height: 16px; color: var(--jc-text-2); }
.jebi-bak__input {
  width: 100%;
  height: 44px;
  padding: 0 14px;
  border: 0;
  border-radius: 14px;
  background: rgba(245, 242, 234, .06);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
  box-shadow: inset 0 0 0 1px rgba(245, 242, 234, .14);
  color: var(--jc-text);
  font: 400 15px/1 var(--jc-sans);
  outline: none;
  transition: box-shadow .12s var(--jc-ease), background-color .12s var(--jc-ease);
}
.jebi-bak__input::placeholder { color: var(--jc-text-3); }
.jebi-bak__input:hover { box-shadow: inset 0 0 0 1px rgba(245, 242, 234, .3); }
.jebi-bak__input:focus-visible { box-shadow: inset 0 0 0 1px var(--jc-focus), 0 0 0 1px var(--jc-focus); background: rgba(245, 242, 234, .1); }
.jebi-bak__input:disabled { opacity: .6; }
.jebi-bak__select-wrap { position: relative; display: block; }
/* the picker: the text input's surface, with room on the right for the chevron */
.jebi-bak__select { appearance: none; -webkit-appearance: none; padding-right: 40px; cursor: pointer; text-overflow: ellipsis; }
.jebi-bak__select:disabled { cursor: default; }
.jebi-bak__select option { color: #14120f; background: #f5f2ea; }
.jebi-bak__select-chevron { position: absolute; right: 14px; top: 50%; transform: translateY(-50%); display: flex; color: var(--jc-text-2); pointer-events: none; }
/* a text input whose value breaks its rule: the danger hairline, and one plain line under it */
.jebi-bak__input[aria-invalid="true"],
.jebi-bak__input[aria-invalid="true"]:hover { box-shadow: inset 0 0 0 1px var(--jc-danger); }
.jebi-bak__input[aria-invalid="true"]:focus-visible { box-shadow: inset 0 0 0 1px var(--jc-danger), 0 0 0 1px var(--jc-danger); }
.jebi-bak__text { display: flex; flex-direction: column; gap: 6px; border-radius: 14px; }
.jebi-bak__text[data-pulse="a"] { animation: jebi-bak-pulse-a .8s var(--jc-ease); }
.jebi-bak__text[data-pulse="b"] { animation: jebi-bak-pulse-b .8s var(--jc-ease); }
.jebi-bak__field-error { margin: 0; padding: 0 2px; color: var(--jc-danger); font-size: 12.5px; line-height: 16px; overflow-wrap: anywhere; }

/* an amount is a figure, not a box: display type, unit in mono, a hairline, the balance at right */
.jebi-bak__amount { display: flex; flex-direction: column; min-width: 0; }
.jebi-bak__figure {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  padding: 0 6px 8px;
  border-bottom: 1px solid rgba(245, 242, 234, .18);
  box-shadow: 0 1px 0 transparent;
  cursor: text;
  transition: border-color .15s var(--jc-ease), box-shadow .15s var(--jc-ease);
}
.jebi-bak__figure:hover { border-bottom-color: rgba(245, 242, 234, .36); }
.jebi-bak__figure:focus-within { border-bottom-color: var(--jc-focus); box-shadow: 0 1px 0 var(--jc-focus); }
.jebi-bak__figure-box {
  display: inline-grid;
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  font: 600 34px/38px var(--jc-display);
  letter-spacing: -.02em;
  font-variant-numeric: tabular-nums;
}
.jebi-bak__figure-box::after {
  content: attr(data-value);
  padding-right: 2px;
  grid-area: 1 / 1;
  visibility: hidden;
  height: 0;
  white-space: pre;
  font: inherit;
  letter-spacing: inherit;
}
.jebi-bak__figure-input {
  grid-area: 1 / 1;
  /* no intrinsic width of its own: the hidden copy sizes the column, the input fills it */
  width: 0;
  min-width: 100%;
  height: 38px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--jc-text);
  caret-color: var(--jc-text);
  font: inherit;
  letter-spacing: inherit;
  outline: none;
}
.jebi-bak__figure-input::placeholder { color: rgba(245, 242, 234, .3); opacity: 1; }
.jebi-bak__figure-input:disabled { opacity: .6; }
/* the row is the field: text cursor everywhere but the chips, a resting caret cue while empty */
.jebi-bak__amount { cursor: text; }
.jebi-bak__amount .jebi-bak__chip { cursor: pointer; }
.jebi-bak__amount[data-empty] .jebi-bak__figure { border-bottom-color: rgba(245, 242, 234, .36); }
.jebi-bak__figure-box::before {
  content: '';
  grid-area: 1 / 1;
  justify-self: end;
  align-self: center;
  width: 2px;
  height: 60%;
  border-radius: 1px;
  background: rgba(245, 242, 234, .5);
  pointer-events: none;
  opacity: 0;
}
.jebi-bak__amount[data-empty] .jebi-bak__figure-box::before { opacity: 1; }
.jebi-bak__amount[data-empty] .jebi-bak__figure:focus-within .jebi-bak__figure-box::before { opacity: 0; }
.jebi-bak__figure:focus-within { outline: 2px solid var(--jc-focus); outline-offset: 2px; border-radius: 4px; }
/* "Enter an amount ↑": the runner was sent to the figure; a brief pulse shows which one */
@keyframes jebi-bak-pulse-a { 0%, 100% { box-shadow: 0 0 0 0 rgba(245, 242, 234, 0); } 35% { box-shadow: 0 0 0 6px rgba(245, 242, 234, .18); } }
@keyframes jebi-bak-pulse-b { 0%, 100% { box-shadow: 0 0 0 0 rgba(245, 242, 234, 0); } 35% { box-shadow: 0 0 0 6px rgba(245, 242, 234, .18); } }
.jebi-bak__amount[data-pulse] { border-radius: 8px; }
.jebi-bak__amount[data-pulse="a"] { animation: jebi-bak-pulse-a .8s var(--jc-ease); }
.jebi-bak__amount[data-pulse="b"] { animation: jebi-bak-pulse-b .8s var(--jc-ease); }
.jebi-bak__amount[data-pulse] .jebi-bak__figure { border-bottom-color: var(--jc-focus); }
.jebi-bak__unit { flex: none; font: 500 13px/1 var(--jc-mono); color: var(--jc-text-2); }
.jebi-bak__balance {
  flex: none;
  margin-left: auto;
  padding-left: 8px;
  font: 400 12px/1 var(--jc-mono);
  font-variant-numeric: tabular-nums;
  color: var(--jc-text-3);
  white-space: nowrap;
}
.jebi-bak__amount[data-tone="error"] .jebi-bak__figure,
.jebi-bak__amount[data-tone="error"] .jebi-bak__figure:focus-within { border-bottom-color: var(--jc-danger); box-shadow: 0 1px 0 var(--jc-danger); }
.jebi-bak__amount[data-tone="error"] .jebi-bak__figure-input { color: var(--jc-danger); }
.jebi-bak__amount[data-tone="error"] .jebi-bak__balance { color: var(--jc-danger); }
.jebi-bak__chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
/* the presets row, with the fee pushed to its right end (no line of its own) */
.jebi-bak__chiprow { display: flex; align-items: flex-end; gap: 8px; }
.jebi-bak__chiprow .jebi-bak__chips { flex: 1 1 auto; min-width: 0; }
.jebi-bak__fee { margin-left: auto; flex: none; font-size: 13px; line-height: 16px; color: var(--jc-text-2); white-space: nowrap; }
.jebi-bak__chiprow .jebi-bak__fee { padding-bottom: 6px; }
.jebi-bak__skip { margin-left: auto; flex: none; padding: 0 0 6px; border: 0; background: none; cursor: pointer;
  font: inherit; font-size: 13px; line-height: 16px; color: var(--jc-text-2); white-space: nowrap;
  text-decoration: underline; text-decoration-color: transparent; text-underline-offset: 3px; }
.jebi-bak__skip:hover { color: var(--jc-text); text-decoration-color: currentColor; }
.jebi-bak__skip:focus-visible { outline: 2px solid var(--jc-text); outline-offset: 2px; border-radius: 4px; }
.jebi-bak__fee + .jebi-bak__skip { margin-left: 12px; }
.jebi-bak__skiprow { display: flex; justify-content: flex-end; margin-top: 10px; }
.jebi-bak__skiprow .jebi-bak__skip { padding: 0; }
.jebi-bak__chip {
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  box-shadow: inset 0 0 0 1px rgba(245, 242, 234, .18);
  color: var(--jc-text-2);
  font: 500 12px/28px var(--jc-mono);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background-color .15s var(--jc-ease), box-shadow .15s var(--jc-ease), color .15s var(--jc-ease);
}
.jebi-bak__chip:hover:not(:disabled) { box-shadow: inset 0 0 0 1px rgba(245, 242, 234, .36); color: var(--jc-text); }
.jebi-bak__chip[aria-pressed="true"] { background: rgba(245, 242, 234, .16); box-shadow: inset 0 0 0 1px rgba(245, 242, 234, .5); color: var(--jc-text); }
.jebi-bak__chip:focus-visible { outline: 2px solid var(--jc-focus); outline-offset: 2px; }
.jebi-bak__chip:disabled { opacity: .5; cursor: default; }
/* a chain card's amounts: the same figure, smaller */
.jebi-bak__amount--small .jebi-bak__figure { padding-bottom: 6px; }
.jebi-bak__amount--small .jebi-bak__figure-box { font-size: 24px; line-height: 30px; }
.jebi-bak__amount--small .jebi-bak__figure-input { height: 30px; }
.jebi-bak__amount--small .jebi-bak__chips { margin-top: 8px; }
/* with a figure on the card the description keeps to one line, so the bottom block fits */
.jebi-bak--amount:not(.jebi-bak--detail) .jebi-bak__description { -webkit-line-clamp: 1; }
.jebi-bak__notice { margin-bottom: 10px; font-size: 13px; line-height: 1.45; color: var(--jc-text); }

/* the action: one off-white pill, label left, cost in a mono capsule right */
.jebi-bak__foot { margin-top: auto; }
.jebi-bak__button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 50px;
  padding: 6px 8px 6px 22px;
  border: 0;
  border-radius: 999px;
  background: var(--jc-text);
  color: var(--jc-ink);
  font: 600 15px/1.2 var(--jc-sans);
  text-align: left;
  cursor: pointer;
  transition: transform .12s var(--jc-ease), background-color .2s var(--jc-ease), color .2s var(--jc-ease), box-shadow .2s var(--jc-ease);
}
.jebi-bak__button-label { display: inline-flex; align-items: center; gap: 8px; min-width: 0; padding: 4px 0; overflow-wrap: anywhere; }
.jebi-bak__cost {
  flex: none;
  padding: 8px 12px;
  border-radius: 999px;
  background: rgba(11, 10, 8, .08);
  font: 500 13px/1 var(--jc-mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.jebi-bak__cost--icon { display: grid; place-items: center; width: 34px; height: 34px; padding: 0; }
.jebi-bak__button:hover:not(:disabled) { background: #fff; }
.jebi-bak__button:active:not(:disabled) { transform: scale(.98); }
.jebi-bak__button:focus-visible, .jebi-bak__open:focus-visible, .jebi-bak__hash:focus-visible {
  outline: 2px solid var(--jc-focus);
  outline-offset: 2px;
}
.jebi-bak__button:disabled {
  background: rgba(245, 242, 234, .1);
  box-shadow: inset 0 0 0 1px rgba(245, 242, 234, .1);
  color: var(--jc-text-2);
  cursor: default;
}
.jebi-bak__button:disabled .jebi-bak__cost { background: rgba(245, 242, 234, .08); }
.jebi-bak__cost { transition: background-color .2s var(--jc-ease); }
.jebi-bak__button--review, .jebi-bak__button--retry {
  background: transparent;
  color: var(--jc-text);
  box-shadow: inset 0 0 0 1px rgba(245, 242, 234, .5);
}
.jebi-bak__button--review .jebi-bak__cost, .jebi-bak__button--retry .jebi-bak__cost { background: rgba(245, 242, 234, .1); }
.jebi-bak__button--review:hover:not(:disabled), .jebi-bak__button--retry:hover:not(:disabled) { background: rgba(245, 242, 234, .1); }
.jebi-bak__button--retry { justify-content: center; padding-left: 8px; }
.jebi-bak__button--next { margin-top: 8px; }
/* blocked only by a missing amount: plain words pointing up, not a box that reads like a field */
.jebi-bak__button--prompt {
  justify-content: center;
  padding-left: 8px;
  background: transparent;
  color: var(--jc-text-2);
  font-weight: 500;
}
.jebi-bak__button--prompt:hover:not(:disabled) { background: transparent; color: var(--jc-text); text-decoration: underline; text-underline-offset: 3px; }
.jebi-bak__spin {
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1.5px solid currentColor;
  border-right-color: transparent;
  animation: jebi-bak-spin .8s linear infinite;
}
.jebi-bak__line { margin: 8px 6px 0; font-size: 12.5px; line-height: 16px; color: var(--jc-text-2); }
.jebi-bak__pending { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.jebi-bak__hash {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font: 500 13px/18px var(--jc-mono);
  font-variant-numeric: tabular-nums;
  color: var(--jc-text);
  text-decoration: underline rgba(245, 242, 234, .3);
  text-underline-offset: 3px;
  border-radius: 4px;
}
.jebi-bak__hash:hover { text-decoration-color: currentColor; }
.jebi-bak__success {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 50px;
  padding: 6px 18px 6px 16px;
  border-radius: 999px;
  background: rgba(11, 10, 8, .4);
  box-shadow: inset 0 0 0 1px var(--jc-success);
  font-size: 14px;
  animation: jebi-bak-rise .3s var(--jc-ease) both;
}
.jebi-bak__success-label { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; color: var(--jc-success); white-space: nowrap; }
.jebi-bak__explorer-link { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; }
.jebi-bak__points { margin-left: auto; font: 500 13px/1 var(--jc-mono); font-variant-numeric: tabular-nums; color: var(--jebi-card-amber-text, #F0AE3C); white-space: nowrap; }
.jebi-bak__error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0 0 8px;
  color: var(--jc-danger);
  font-size: 13px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.jebi-bak__error .jebi-bak__ico { margin-top: 1px; }

/* compact (X's timeline, the extension panel): the same card at a lower height.
   The photograph is a band behind the top row; the scrim and the pill are unchanged. */
.jebi-bak--compact { min-height: 0; padding: 14px; border-radius: var(--jebi-card-radius, 24px); }
.jebi-bak--compact .jebi-bak__ph { max-height: 190px; object-position: 50% 42%; }
.jebi-bak--compact { background-size: 100% auto; background-position: 50% 0; }
.jebi-bak--compact .jebi-bak__bottom {
  margin: 0 -14px -14px;
  padding: 68px 14px 14px;
  background: linear-gradient(180deg, rgba(11, 10, 8, 0) 0, rgba(11, 10, 8, .86) 70px, rgba(11, 10, 8, .98) 132px, var(--jc-ink) 150px);
}
.jebi-bak--compact .jebi-bak__title { font-size: 22px; margin-bottom: 6px; }
.jebi-bak--compact .jebi-bak__description { margin-bottom: 10px; }
.jebi-bak--compact .jebi-bak__metaline { margin-bottom: 14px; }
.jebi-bak--compact .jebi-bak__button, .jebi-bak--compact .jebi-bak__success { min-height: 46px; }
.jebi-bak--compact .jebi-bak__input { height: 42px; }
.jebi-bak--compact .jebi-bak__figure-box { font-size: 28px; line-height: 32px; }
.jebi-bak--compact .jebi-bak__figure-input { height: 32px; }
.jebi-bak--compact .jebi-bak__amount--small .jebi-bak__figure-box { font-size: 22px; line-height: 28px; }
.jebi-bak--compact .jebi-bak__amount--small .jebi-bak__figure-input { height: 28px; }

@keyframes jebi-bak-spin { to { transform: rotate(360deg); } }
@keyframes jebi-bak-rise { from { opacity: 0; transform: translateY(6px); } }
@keyframes jebi-bak-pop { from { opacity: 0; transform: scale(.4); } }
/* The shortened swallow motion: the seed drops onto the lamp when a call executes. */
@keyframes jebi-bak-seed {
  0% { transform: translate(18px, -22px) scale(1.5); opacity: 0; }
  55% { transform: translate(0, 0) scale(1.5); opacity: 1; }
  75% { transform: scale(.8); }
  100% { transform: scale(1); }
}
@media (max-height: 640px) { .jebi-bak--fill .jebi-bak__description { display: none; } }
/* phone deck: a card with an amount figure has a fixed height, so the scrim is shorter and, on
   short screens, the description, a chain card's chips and then the title's second line give way */
.jebi-bak--fill.jebi-bak--amount .jebi-bak__bottom {
  padding-top: 76px;
  background: linear-gradient(180deg, rgba(11, 10, 8, 0) 0, rgba(11, 10, 8, .72) 48px, rgba(11, 10, 8, .94) 76px, var(--jc-ink) 130px);
}
@media (max-height: 760px) {
  .jebi-bak--fill.jebi-bak--amount .jebi-bak__description { display: none; }
  .jebi-bak--fill .jebi-bak__amount--small .jebi-bak__chips { display: none; }
}
@media (max-height: 700px) {
  .jebi-bak--fill.jebi-bak--amount .jebi-bak__title { -webkit-line-clamp: 1; font-size: 24px; }
  .jebi-bak--fill.jebi-bak--amount .jebi-bak__figure-box { font-size: 28px; line-height: 32px; }
  .jebi-bak--fill.jebi-bak--amount .jebi-bak__figure-input { height: 32px; }
  .jebi-bak--fill.jebi-bak--amount .jebi-bak__metaline { margin-bottom: 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .jebi-bak *, .jebi-bak *::before { animation: none !important; transition: none !important; }
  .jebi-bak__spin { border-right-color: currentColor; opacity: .5; }
}
`;
