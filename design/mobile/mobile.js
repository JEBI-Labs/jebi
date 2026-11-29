// Mobile card browsing prototype.
// Swipe left: the card folds into its own tag and flies off as the swallow; a swallow drops the seed that lights the next card.
// Swipe right: the swallow brings the last card back.
// The swap itself is immediate — the next card is usable at once and the flight plays on top, so quick swipes are never dropped.
// ?slow=N stretches every duration (used for screenshots and for studying the motion).
const SLOW = Number(new URLSearchParams(location.search).get('slow') || 1);
document.documentElement.style.setProperty('--slow', SLOW);
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const ms = (n) => (REDUCED ? 0 : n * SLOW);
const wait = (n) => new Promise((r) => setTimeout(r, ms(n)));
const EASE = 'cubic-bezier(.22,1,.36,1)';

const CARDS = window.JEBI_CARDS;
const stack = document.getElementById('stack'), app = document.getElementById('app');
let idx = 0;
const nodes = CARDS.map((c) => window.jebiCard(c)); nodes.forEach((n) => stack.prepend(n)); // first card on top
nodes.forEach((n) => { const run = n.querySelector('.run'); const b = document.createElement('button'); b.className = 'run'; b.textContent = run.textContent; run.replaceWith(b); });

const layout = () => {
  nodes.forEach((n, i) => { const d = i - idx; const lit = n.classList.contains('lit');
    n.className = 'jc' + (d < 0 ? ' gone' : d === 1 ? ' peek' : d === 2 ? ' peek2' : d > 2 ? ' gone' : '') + (lit ? ' lit' : ''); n.style.transform = ''; n.style.opacity = ''; n.inert = d !== 0; });
  document.getElementById('dots').innerHTML = CARDS.map((_, i) => `<i class="${i === idx ? 'on' : ''}"></i>`).join('');
};

// each flight gets its own bird, so flights can overlap
const bird = (w) => { const b = document.createElement('div'); b.className = 'bird'; b.style.cssText = `width:${w}px;height:${w / 2}px;margin:${-w / 4}px 0 0 ${-w / 2}px`;
  b.innerHTML = `<svg width="${w}" height="${w / 2}"><use href="#tag"/></svg>`; app.append(b); return b; };
const along = (b, d, dur, from = 1, to = 1) => { b.style.offsetPath = `path("${d}")`; b.style.offsetRotate = 'auto';
  return b.animate([{ offsetDistance: '0%', opacity: from }, { offsetDistance: '100%', opacity: to }], { duration: ms(dur), easing: EASE, fill: 'forwards' }).finished; };
const centre = () => { const s = stack.getBoundingClientRect(), a = app.getBoundingClientRect(); return [s.left - a.left + s.width / 2, s.top - a.top + (s.height - 28) / 2, a.width]; };

// a swallow crosses above the card and drops the seed onto its lamp
async function deliver(card) {
  if (REDUCED) return card.classList.add('lit');
  await wait(180);
  const a = app.getBoundingClientRect(), l = card.querySelector('.lamp').getBoundingClientRect();
  const lx = l.left - a.left + l.width * 0.185, ly = l.top - a.top + l.height / 2, W = a.width;
  // The seed is carried at the front of the bird (its beak). The path is anchored on the seed, so the
  // bird swoops down, sets the seed exactly on the lamp, and leaves without it. Nothing is dropped behind.
  const b = bird(60); b.style.offsetAnchor = '81.5% 50%';
  await along(b, `M ${-70} ${ly - 150} C ${W * 0.02} ${ly - 140}, ${lx - 96} ${ly - 46}, ${lx} ${ly}`, 460);
  card.classList.add('lit'); b.style.setProperty('--dt', 'transparent');
  await along(b, `M ${lx} ${ly} C ${lx + 96} ${ly + 46}, ${W * 0.62} ${ly - 60}, ${W + 80} ${ly - 170}`, 560);
  b.remove();
}

function next() {
  if (idx >= CARDS.length - 1) return layout();
  const card = nodes[idx], [cx, cy, W] = centre();
  card.classList.remove('drag'); card.classList.add('morph');          // the card folds into its tag…
  idx++; layout(); card.className = 'jc morph lit'; card.inert = true;   // …while the next one is already usable
  setTimeout(() => { card.className = 'jc gone lit'; }, ms(320));
  if (!REDUCED) { const b = bird(96); b.animate([{ scale: 2.4 }, { scale: 1 }], { duration: ms(260), easing: EASE });
    along(b, `M ${cx} ${cy} C ${cx + 60} ${cy - 160}, ${W * 0.8} ${cy - 260}, ${W + 120} ${cy - 420}`, 700, 0.9, 1).then(() => b.remove()); }   // …and flies off, tail last
  const arriving = nodes[idx]; if (!arriving.classList.contains('lit')) deliver(arriving);
}

function prev() {
  if (idx === 0) return layout();
  idx--; const card = nodes[idx], [cx, cy, W] = centre();
  if (REDUCED) return layout();
  card.className = 'jc morph lit'; card.style.transition = 'none'; card.offsetWidth; card.style.transition = '';
  const b = bird(96);                                                  // the swallow brings the card back
  along(b, `M ${-80} ${cy - 300} C ${W * 0.2} ${cy - 260}, ${cx - 80} ${cy - 120}, ${cx} ${cy}`, 420).then(() => { b.animate([{ opacity: 1, scale: 1 }, { opacity: 0, scale: 2.4 }], { duration: ms(220), fill: 'forwards' }).finished.then(() => b.remove()); });
  setTimeout(layout, ms(220));
}

// drag: follows the finger; a sideways flick commits, a vertical move is ignored
let sx = 0, sy = 0, dx = 0, on = false;
stack.addEventListener('pointerdown', (e) => { on = true; sx = e.clientX; sy = e.clientY; dx = 0; nodes[idx].classList.add('drag'); });
addEventListener('pointermove', (e) => { if (!on) return; dx = e.clientX - sx; if (Math.abs(e.clientY - sy) > Math.abs(dx) + 12) return;
  nodes[idx].style.transform = `translateX(${dx}px) rotate(${dx / 28}deg) scale(${1 - Math.min(Math.abs(dx), 160) / 1400})`; });
const end = () => { if (!on) return; on = false; nodes[idx].classList.remove('drag'); if (dx < -70) next(); else if (dx > 70) prev(); else layout(); };
addEventListener('pointerup', end); addEventListener('pointercancel', end);
addEventListener('keydown', (e) => (e.key === 'ArrowRight' ? next() : e.key === 'ArrowLeft' && prev()));

layout(); deliver(nodes[0]);
window.jebi = { next, prev };
