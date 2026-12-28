// JEBI deck engine. Slides are <section class="slide" data-steps="n" data-ground="dark|paper|brass">.
// Elements appear with data-at="n" and leave with data-until="n". Each slide gets "enter", "step" and "leave" events.
// Keys: → / Space next step, ← back, ↑↓ slide, C camera-safe zone, H hide the timer, T reset the timer, F fullscreen.
// URL: #slide.step (for example #4.2).
(() => {
  const stage = document.getElementById('stage');
  const slides = [...document.querySelectorAll('.slide')];
  const bar = document.getElementById('bar'), pos = document.querySelector('#count .pos'), time = document.querySelector('#count .time');
  let s = 0, k = 0, t0 = null, shown = -1;
  const steps = (i) => Number(slides[i].dataset.steps || 0);
  const total = slides.reduce((n, _, i) => n + steps(i) + 1, 0);
  // Scale the 1920×1080 stage to whatever box the page really has. Phones report their size late and
  // change it on rotation, so measure the document, not the first innerWidth, and re-fit on every change.
  const fit = () => { const de = document.documentElement, w = de.clientWidth || innerWidth, h = de.clientHeight || innerHeight;
    const z = Math.min(w / 1920, h / 1080); stage.style.transform = `scale(${z}) translate(-50%,-50%)`; };
  const render = () => {
    slides.forEach((el, i) => el.classList.toggle('on', i === s));
    const cur = slides[s];
    cur.querySelectorAll('[data-at]').forEach((el) => el.classList.toggle('in', k >= Number(el.dataset.at)));
    cur.querySelectorAll('[data-until]').forEach((el) => el.classList.toggle('out', k >= Number(el.dataset.until)));
    cur.dataset.step = k; stage.dataset.ground = cur.dataset.ground || 'dark';
    if (shown !== s) { slides[shown]?.dispatchEvent(new CustomEvent('leave')); shown = s; cur.dispatchEvent(new CustomEvent('enter', { detail: k })); }
    cur.dispatchEvent(new CustomEvent('step', { detail: k }));
    const done = slides.slice(0, s).reduce((n, _, i) => n + steps(i) + 1, 0) + k + 1;
    bar.style.width = (100 * done / total) + '%';
    pos.textContent = String(s + 1).padStart(2, '0') + ' / ' + String(slides.length).padStart(2, '0');
    try { history.replaceState(null, '', '#' + (s + 1) + '.' + k); } catch (e) { /* sandboxed viewers may refuse */ }
  };
  const go = (ns, nk) => { s = Math.max(0, Math.min(slides.length - 1, ns)); k = Math.max(0, Math.min(steps(s), nk)); if (t0 === null) t0 = performance.now(); render(); };
  const next = () => (k < steps(s) ? go(s, k + 1) : s < slides.length - 1 && go(s + 1, 0));
  const prev = () => (k > 0 ? go(s, k - 1) : s > 0 && go(s - 1, steps(s - 1)));
  addEventListener('keydown', (e) => {
    if (['ArrowRight', ' ', 'PageDown', 'Enter'].includes(e.key)) { e.preventDefault(); next(); }
    else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(e.key)) prev();
    else if (e.key === 'ArrowDown') go(s + 1, 0);
    else if (e.key === 'ArrowUp') go(s - 1, 0);
    else if (e.key === 'c') document.body.classList.toggle('showcam');
    else if (e.key === 'h') document.body.classList.toggle('clean');
    else if (e.key === 't') t0 = performance.now();
    else if (e.key === 'f') document.documentElement.requestFullscreen?.();
  });
  // tap or click: right side goes forward, the left quarter goes back. The whole window counts, not only the slide:
  // held upright, a phone is mostly black bars. A sideways swipe works too.
  addEventListener('click', (e) => { if (e.target.closest?.('button,a,video')) return; (e.clientX / document.documentElement.clientWidth < 0.25 ? prev : next)(); });
  let x0 = null, y0 = 0;
  addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; y0 = e.touches[0].clientY; }, { passive: true });
  addEventListener('touchend', (e) => { if (x0 === null) return; const t = e.changedTouches[0], dx = t.clientX - x0; x0 = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > 1.5 * Math.abs(t.clientY - y0)) (dx < 0 ? next : prev)(); }, { passive: true });
  setInterval(() => { if (t0 === null) return; const d = Math.floor((performance.now() - t0) / 1000); time.textContent = Math.floor(d / 60) + ':' + String(d % 60).padStart(2, '0'); time.style.color = d > 290 ? '#F0766A' : ''; }, 500);
  addEventListener('resize', fit); addEventListener('load', fit); addEventListener('orientationchange', fit);
  window.visualViewport?.addEventListener('resize', fit);
  if (window.ResizeObserver) new ResizeObserver(fit).observe(document.documentElement);
  fit();
  const [hs, hk] = (location.hash.slice(1) || '1.0').split('.').map(Number);
  s = Math.max(0, Math.min(slides.length - 1, (hs || 1) - 1)); k = Math.min(steps(s), hk || 0);
  window.deck = { go, next, prev };
  addEventListener('DOMContentLoaded', render); if (document.readyState !== 'loading') requestAnimationFrame(render);
})();
