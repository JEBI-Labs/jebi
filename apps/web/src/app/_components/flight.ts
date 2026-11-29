/**
 * The swallow motion (design/README "Swallow motion", design/mobile/mobile.js): the tag glyph
 * flies with its notch trailing and sets the seed on a card's lamp. Flights are decorative,
 * run on top of the page and never block interaction.
 */
import { TAG_SVG } from "./ui/Icon";

export const EASE = "cubic-bezier(.22,1,.36,1)";

export function reducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** ?slow=N stretches every flight, to study the motion and to capture it. */
export function slowFactor(): number {
  if (typeof window === "undefined") return 1;
  const n = Number(new URLSearchParams(window.location.search).get("slow"));
  return n > 0 ? n : 1;
}

export function makeBird(container: HTMLElement, w: number, dot = "#F0AE3C"): HTMLDivElement {
  const b = document.createElement("div");
  b.className = "bird";
  b.setAttribute("aria-hidden", "true");
  b.style.cssText = `width:${w}px;height:${w / 2}px;margin:${-w / 4}px 0 0 ${-w / 2}px`;
  b.innerHTML = TAG_SVG(w, dot);
  container.append(b);
  return b;
}

export function along(b: HTMLElement, d: string, dur: number, from = 1, to = 1): Promise<unknown> {
  b.style.offsetPath = `path("${d}")`;
  b.style.offsetRotate = "auto";
  return b.animate(
    [{ offsetDistance: "0%", opacity: from }, { offsetDistance: "100%", opacity: to }],
    { duration: dur * slowFactor(), easing: EASE, fill: "forwards" },
  ).finished.catch(() => {});
}

/**
 * A swallow crosses above the card and sets the seed on its lamp. The path is anchored on the
 * seed (the bird's beak), so the seed lands exactly on the lamp and the bird leaves without it.
 */
export async function deliverSeed(container: HTMLElement, lamp: Element | null, onLand: () => void): Promise<void> {
  if (!lamp || reducedMotion() || typeof container.animate !== "function") {
    onLand();
    return;
  }
  const a = container.getBoundingClientRect();
  const l = lamp.getBoundingClientRect();
  const lx = l.left - a.left + l.width / 2;
  const ly = l.top - a.top + l.height / 2;
  const W = a.width;
  const b = makeBird(container, 60);
  b.style.offsetAnchor = "81.5% 50%";
  await along(b, `M ${-70} ${ly - 150} C ${W * 0.02} ${ly - 140}, ${lx - 96} ${ly - 46}, ${lx} ${ly}`, 460);
  onLand();
  b.querySelector("circle")?.setAttribute("fill", "transparent");
  await along(b, `M ${lx} ${ly} C ${lx + 96} ${ly + 46}, ${W * 0.62} ${ly - 60}, ${W + 80} ${ly - 170}`, 560);
  b.remove();
}
