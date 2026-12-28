// Slide behaviour that goes beyond reveals: the live card on slide 3 and the demo captures on slide 4.

// 3 · the product card, large. On the last step it runs: pending, then executed. A simulation, labelled as one on the slide.
const live = document.getElementById('livecard'), solution = document.getElementById('solution');
const card = window.jebiCard({ img: 'chain', kind: 'Chain call', title: 'Bridge to GIWA and buy DexGate', amt: 'Any amount', desc: 'Bridge ETH, wrap it, then buy DXGT on its Ammora curve.', meta: '3 blocks', by: '0x0a13…5A75', cta: 'Bridge ETH to GIWA' }, '../img/'); live.append(card);
const body = card.querySelector('.body'); const idle = card.querySelector('.run');
// direction A: the action pill carries the cost
const label = document.createElement('span'); label.textContent = idle.textContent; idle.textContent = ''; idle.append(label, card.querySelector('.amt'));
let timers = [];
const setState = (state) => {
  timers.forEach(clearTimeout); timers = [];
  body.querySelector('.run, .done')?.remove();
  const lamp = card.querySelector('.lamp');
  if (state === 'idle') { body.append(idle); idle.disabled = false; label.textContent = 'Bridge ETH to GIWA'; lamp.style.setProperty('--dt', 'var(--jebi-seed)'); return; }
  if (state === 'pending') { body.append(idle); idle.disabled = true; label.textContent = 'Step 1 of 3 · confirm in wallet'; return; }
  const done = document.createElement('div'); done.className = 'done'; done.innerHTML = '✓ 3 steps done<span>0x8f2c…a41e</span><b>+30 MOI</b>'; body.append(done);
  lamp.style.setProperty('--dt', 'var(--jebi-success)');
};
card.classList.add('lit');
const run = () => { setState('pending'); timers.push(setTimeout(() => { if (idle.isConnected) label.textContent = 'Step 2 of 3 · confirm in wallet'; }, 900), setTimeout(() => setState('done'), 1900)); };
solution.addEventListener('step', (e) => (e.detail === 3 ? run() : setState('idle')));
idle.addEventListener('click', run);

// 4 · demo chapters: step 0 is chapter 1
const demo = document.getElementById('demo');
demo.addEventListener('step', (e) => demo.querySelectorAll('[data-i]').forEach((el) => el.classList.toggle('cur', Number(el.dataset.i) === e.detail + 1)));

// Stamps: a thing that counts lands from above, hits, and settles. The resting state is the CSS one, so a slide
// that is skipped, printed or shown with reduced motion is simply complete.
const still = matchMedia('(prefers-reduced-motion: reduce)');
const HIT = 150; // ms from the start of a stamp to the moment it lands
const motion = () => { let fx = [], ticks = [];
  return {
    play(el, frames, opt) { if (el && !still.matches) fx.push(el.animate(frames, { fill: 'backwards', ...opt })); },
    at(ms, fn) { still.matches ? fn() : ticks.push(setTimeout(fn, ms)); },
    stamp(el, hit, from = 2.4) { this.play(el, [
      { opacity: 0, transform: `scale(${from}) rotate(-9deg)`, easing: 'cubic-bezier(.55,0,1,.45)' },
      { opacity: 1, transform: 'scale(.88)', offset: .55 }, { opacity: 1, transform: 'scale(1.06)', offset: .78 }, { opacity: 1, transform: 'none' }],
      { delay: hit - HIT, duration: HIT / .55 }); },
    jolt(el, hit, px) { this.play(el, [{ transform: 'none' }, { transform: `translateY(${px}px)`, offset: .25 }, { transform: `translateY(${-px / 2}px)`, offset: .6 }, { transform: 'none' }], { delay: hit, duration: 170, fill: 'none' }); },
    // a list falls open: each row swings down from its top edge, one after the other
    fall(rows, start, gap = 62) { [...rows].forEach((li, i) => this.play(li, [
      { opacity: 0, transform: 'perspective(700px) rotateX(-92deg)' }, { opacity: 1, transform: 'perspective(700px) rotateX(14deg)', offset: .65 }, { opacity: 1, transform: 'none' }],
      { delay: start + i * gap, duration: 360, easing: 'ease-out' })); },
    clear() { fx.forEach((x) => x.cancel()); ticks.forEach(clearTimeout); fx = []; ticks = []; } }; };

// 5 · the sites are stamped down one by one; then they fall onto each other, the pile becomes the card, and a ring
// walks through its steps while the projects behind them slide out from under it.
const gap = document.getElementById('gap'), gfx = motion(); let gstep = -1;
const G = { tiles: gap.querySelectorAll('.sites>div'), card: gap.querySelector('.gapcard'), ring: gap.querySelector('.ring') };
const PILE = [[220, 140, -7], [-220, 140, 5], [220, -140, 4], [-220, -140, -3]].map(([x, y, r]) => `translate(${x}px,${y}px) scale(.62) rotate(${r}deg)`);
const olds = [...gap.querySelectorAll('[data-until]')].filter((e) => !e.matches('.zig,.zigdot')), [oldRows, newRows] = gap.querySelectorAll('.rows');
const ring = (delay) => { const at = (y, offset, opacity = 1) => ({ transform: `translateY(${y}px)`, offset, opacity });
  if (!still.matches) gfx.play(G.ring, [at(0, 0, 0), at(0, .03), at(0, .27), at(66, .32), at(66, .57), at(132, .62), at(132, .92), at(132, 1, 0)], { delay, duration: 3400, iterations: Infinity }); };
const sitesIn = () => { [420, 570, 700, 810].forEach((t, i) => gfx.stamp(G.tiles[i], t, 1.35)); gfx.fall(oldRows.children, 480, 90);
  gap.querySelectorAll('.zig,.zigdot').forEach((e) => gfx.play(e, [{ opacity: 0 }, { opacity: 1 }], { delay: 900, duration: 300 })); };
const sitesBack = () => { G.tiles.forEach((t, i) => gfx.play(t, [{ transform: PILE[i] }, { transform: 'none' }], { delay: i * 40, duration: 320, easing: 'cubic-bezier(.22,1,.36,1)' })); gfx.fall(oldRows.children, 80, 70); };
const merge = () => { const land = [230, 360, 470, 560], HITS5 = 820, pile = gap.querySelector('.sites');
  olds.forEach((e) => gfx.play(e, [{ opacity: 1 }, { opacity: 1 }], { duration: HITS5 - 110, fill: 'none' }));
  G.tiles.forEach((t, i) => { t.style.zIndex = i;
    gfx.play(t, [{ transform: 'none', easing: 'cubic-bezier(.6,0,.9,.5)' }, { transform: PILE[i] }], { delay: land[i] - 230, duration: 230, fill: 'both' }); gfx.jolt(pile, land[i], 6); });
  gfx.play(pile, [{ transform: 'none' }, { transform: 'scale(.72)' }], { delay: 620, duration: 120, fill: 'none', easing: 'ease-in' });
  gfx.stamp(G.card, HITS5, .3);
  gfx.play(G.card, [{ boxShadow: '0 0 0 3px #E9A732, 0 0 0 0 rgba(233,167,50,.6)' }, { boxShadow: '0 0 0 3px #2A2620, 0 0 0 70px rgba(233,167,50,0)' }], { delay: HITS5, duration: 620, fill: 'none', easing: 'ease-out' });
  const [one, two] = gap.querySelectorAll('h2[data-at] span'), wipe = [{ clipPath: 'inset(-20% 100% -20% 0)' }, { clipPath: 'inset(-20% -5% -20% 0)' }];
  gfx.stamp(one, HITS5, 1.5); gfx.play(two, wipe, { delay: HITS5 + 130, duration: 360, easing: 'ease-out' });
  gfx.play(gap.querySelector('p.t[data-at]'), [{ opacity: 0 }, { opacity: 1 }], { delay: HITS5 + 330, duration: 300 });
  gfx.fall(newRows.children, HITS5 + 420, 110);
  const go = HITS5 + 760; ring(go);
  const slide = (el, x, delay) => gfx.play(el, [{ opacity: 0, transform: `translateX(${x}px)` }, { opacity: 1, transform: `translateX(${-x / 14}px)`, offset: .7 }, { opacity: 1, transform: 'none' }], { delay, duration: 340, easing: 'ease-out' });
  slide(gap.querySelector('.tag.l'), 170, go + 40); slide(gap.querySelector('.tag.r'), -170, go + 3400 * .6);
  gfx.play(gap.querySelector('.cap'), [{ opacity: 0 }, { opacity: 1 }], { delay: go, duration: 300 }); };
gap.addEventListener('leave', () => { gfx.clear(); gstep = -1; });
gap.addEventListener('step', (e) => { const k = e.detail; if (k === gstep) return; gfx.clear();
  if (k === 0) (gstep === 1 ? sitesBack : sitesIn)(); else if (gstep === 0) merge(); else ring(300);
  gstep = k; });

// 6 · our row: four ticks, then the score
const compare = document.getElementById('compare'), cfx = motion(); let cstep = -1;
compare.addEventListener('leave', () => { cfx.clear(); cstep = -1; });
compare.addEventListener('step', (e) => { if (e.detail === 2 && cstep !== 2) { const us = compare.querySelector('.us');
    [330, 470, 590, 700].forEach((t, i) => cfx.stamp(us.querySelectorAll('i')[i], t));
    cfx.stamp(us.querySelector('em'), 980, 3); cfx.jolt(us, 980, 5); }
  cstep = e.detail; });

// 13 · James: seven trophies in a quickening run, a beat, then the eighth together with the big 8; the list falls open after it.
// Chong: the terminal prints, the figure counts up, four trophies.
const team = document.getElementById('team'), txn = document.getElementById('txn'), eight = document.getElementById('wins8');
const tfx = motion(), cfx2 = motion(); let raf = 0, tstep = -1;
const HITS = [480, 670, 830, 960, 1070, 1165, 1250, 1640], LAST = HITS[7];
const INK = { backgroundColor: '#17140F', color: '#F3EFE4' };
const countWins = () => { const shelf = team.querySelector('.shelf'), box = shelf.querySelector('.sig'), cups = shelf.querySelectorAll('.cups i');
  if (!still.matches) eight.textContent = '0';
  HITS.forEach((t, i) => { tfx.stamp(cups[i], t); tfx.at(t, () => { eight.textContent = String(i + 1); });
    if (i < 7) { tfx.jolt(shelf.querySelector('.cups'), t, 3); tfx.play(eight, [{ transform: 'scale(1.18)' }, { transform: 'none' }], { delay: t, duration: 90, fill: 'none' }); } });
  tfx.play(box, [INK, INK], { duration: LAST });                       // dark while it counts, brass when it lands
  tfx.play(eight, [{ transform: 'scale(2.6)' }, { transform: 'scale(.86)', offset: .4 }, { transform: 'scale(1.08)', offset: .7 }, { transform: 'none' }], { delay: LAST, duration: 320, fill: 'none' });
  tfx.play(box, [{ transform: 'scale(1.16)', boxShadow: '0 0 0 0 rgba(233,167,50,.65)' }, { transform: 'scale(.97)', offset: .35 }, { transform: 'none', boxShadow: '0 0 0 46px rgba(233,167,50,0)' }], { delay: LAST, duration: 520, fill: 'none', easing: 'ease-out' });
  tfx.jolt(shelf, LAST, 7);
  cups.forEach((c, i) => tfx.play(c, [{ transform: 'none' }, { transform: 'translateY(-12px)', offset: .4 }, { transform: 'none' }], { delay: LAST + 180 + i * 32, duration: 240, fill: 'none', easing: 'ease-out' }));
  tfx.play(document.getElementById('winscap'), [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { delay: LAST + 160, duration: 340, easing: 'ease-out' });
  tfx.fall(team.querySelectorAll('.medals li'), LAST + 330); };
const chong = () => { const col = team.querySelector('.wins');
  [1120, 1270, 1400, 1620].forEach((t, i) => cfx2.stamp(col.querySelectorAll('i')[i], t));
  cfx2.jolt(col, 1620, 5);
  cfx2.play(col.querySelector('.t'), [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { delay: 1700, duration: 340, easing: 'ease-out' });
  if (still.matches) return;
  const t0 = performance.now(); const tick = (t) => { const p = Math.min(1, Math.max(0, t - t0) / 900); txn.textContent = (10.7 * (1 - Math.pow(1 - p, 3))).toFixed(1); if (p < 1) raf = requestAnimationFrame(tick); }; raf = requestAnimationFrame(tick); };
const rest = () => { cancelAnimationFrame(raf); cfx2.clear(); txn.textContent = '10.7'; };
team.addEventListener('enter', () => { tstep = -1; countWins(); });
team.addEventListener('leave', () => { tfx.clear(); rest(); eight.textContent = '8'; });
team.addEventListener('step', (e) => { if (e.detail === tstep) return; rest(); if (e.detail === 1) chong(); tstep = e.detail; });

// 9 · the three rows fall open · 14 · the contact card is stamped down
const chat = document.getElementById('chat'), hfx = motion();
chat.addEventListener('enter', () => hfx.fall(chat.querySelectorAll('.rows li'), 480, 90)); chat.addEventListener('leave', () => hfx.clear());
const close14 = document.getElementById('close'), efx = motion(); let estep = -1;
close14.addEventListener('leave', () => { efx.clear(); estep = -1; });
close14.addEventListener('step', (e) => { if (e.detail === 1 && estep !== 1) { efx.stamp(close14.querySelector('.qr'), 420, 1.5); efx.fall(document.querySelectorAll('#reach>div'), 520, 110); } estep = e.detail; });
