/** Runs `play` before the first paint when the element is already on screen, else once as it is scrolled to. */
function whenSeen(el: HTMLElement | null, play: (el: HTMLElement) => (() => void) | void) {
  if (!el) return;
  let undo: (() => void) | void;
  if (el.getBoundingClientRect().top < window.innerHeight || !("IntersectionObserver" in window)) {
    undo = play(el);
    return () => undo?.();
  }
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    undo = play(el);
  });
  io.observe(el);
  return () => { io.disconnect(); undo?.(); };
}

/**
 * `ref={arrive}` on a list: its rows arrive 50 ms apart, once. Nothing is hidden beforehand, and the
 * class goes away afterwards, so a row added later does not wait for its turn.
 */
export const arrive = (el: HTMLElement | null) => whenSeen(el, (list) => {
  list.classList.add("stagger");
  const timer = window.setTimeout(() => list.classList.remove("stagger"), 1200);
  return () => { window.clearTimeout(timer); list.classList.remove("stagger"); };
});

/** `ref={fillMeter}` on a `.moi-meter`: it fills from 0 when first seen (its value is right all along). */
export const fillMeter = (el: HTMLElement | null) => whenSeen(el, (meter) => { meter.dataset.seen = "true"; });
