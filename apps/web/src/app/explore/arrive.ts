/** When the next card may start: cards whose data lands together still arrive 50 ms apart. */
let next = 0;
const STEP = 50;

/** Fades a card in over its empty plate, one step after the card before it. */
export function arriveInTurn(el: HTMLElement | null) {
  if (!el?.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const now = performance.now();
  const at = Math.max(now, next);
  next = at + STEP;
  const wait = at - now;
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, delay: wait, easing: "cubic-bezier(.22,1,.36,1)", fill: "backwards" });
  // The plate stands where the skeleton stood until the card covers it.
  const plate = { backgroundColor: "var(--jebi-surface)" };
  el.parentElement?.animate([plate, plate], { duration: wait + 420 });
}
