// QA pass over site, mobile and deck: drives the real interactions and reports measurable problems.
// Run: node design/qa/qa.js   (captures go to the system temp folder)
const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
const D = path.join(__dirname, '..'), OUT = path.join(require('os').tmpdir(), 'jebi-qa'); fs.mkdirSync(OUT, { recursive: true });
const issues = []; const note = (where, what) => { issues.push(`${where}: ${what}`); };
const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

(async () => {
  const b = await chromium.launch();
  const open = async (url, vp, opts = {}) => { const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, hasTouch: !!opts.touch, isMobile: !!opts.touch, reducedMotion: opts.reduced ? 'reduce' : 'no-preference' });
    const p = await ctx.newPage(); p.on('pageerror', (e) => note(url.split('/design/')[1] + ' ' + vp.width, 'JS error ' + e.message));
    p.on('console', (m) => m.type() === 'error' && !/demo\.mp4|ERR_FILE_NOT_FOUND/.test(m.text()) && note(url.split('/design/')[1], 'console ' + m.text()));
    await p.goto('file://' + url); await p.evaluate(() => document.fonts.ready); return p; };

  // ───── SITE
  for (const [w, h, touch] of [[1920, 1080], [1440, 900], [1280, 720], [1024, 768], [768, 1024, 1], [390, 844, 1], [360, 640, 1]]) {
    const p = await open(D + '/site/index.html', { width: w, height: h }, { touch }); await p.waitForTimeout(1500);
    const r = await p.evaluate(() => { const R = (e) => { const x = e.getBoundingClientRect(); return { left: x.left, top: x.top, right: x.right, bottom: x.bottom }; };
      const sel = document.querySelector('.jc.sel'); const hero = document.querySelector('.hero'); window.scrollTo(0, 0);
      return { over: document.documentElement.scrollWidth - innerWidth, sel: R(sel), title: R(sel.querySelector('h3')), run: R(sel.querySelector('.run')), cta: R(document.querySelector('.row')), para: R(document.querySelector('.copy p')),
        hero: R(hero), cards: [...document.querySelectorAll('.jc')].map(R), hint: R(document.querySelector('.pager')), hintShown: getComputedStyle(document.querySelector('.pager')).display !== 'none',
        small: [...document.querySelectorAll('button,.jc .open')].map((e) => { const x = e.getBoundingClientRect(); return [e.textContent.trim().slice(0, 16), Math.round(x.height)]; }).filter((x) => x[1] > 0 && x[1] < 44) }; });
    const tag = `site ${w}x${h}`;
    if (r.over > 0) note(tag, `horizontal overflow ${r.over}px`);
    if (r.title.bottom > Math.min(h, r.hero.bottom)) note(tag, `selected card title is below the fold (title bottom ${Math.round(r.title.bottom)}, viewport ${h})`);
    if (r.run.top > r.hero.bottom) note(tag, `the card's action button is clipped by the hero (never visible)`);
    if (hit(r.sel, r.cta)) note(tag, 'selected card overlaps the hero buttons');
    r.cards.forEach((c, i) => { if (hit(c, r.cta)) note(tag, `card ${i} overlaps the hero buttons`); if (hit(c, r.para)) note(tag, `card ${i} overlaps the hero paragraph`); if (r.hintShown && hit(c, r.hint)) note(tag, `card ${i} overlaps the keyboard hint`); });
    if (touch && r.small.length) note(tag, 'touch targets under 44px: ' + JSON.stringify(r.small));
    await p.screenshot({ path: path.join(OUT, `site-${w}.png`) });
    if (w === 1440) { // interactions
      const idx = () => p.evaluate(() => [...document.querySelectorAll('.jc')].findIndex((n) => n.classList.contains('sel')));
      for (let i = 0; i < 6; i++) await p.keyboard.press('ArrowRight'); if (await idx() !== 4) note(tag, 'arrow right does not stop at the last card');
      for (let i = 0; i < 8; i++) await p.keyboard.press('ArrowLeft'); if (await idx() !== 0) note(tag, 'arrow left does not stop at the first card');
      await p.waitForTimeout(600); await p.screenshot({ path: path.join(OUT, 'site-1440-first.png') });
      const pt = await p.evaluate(() => { const c = document.querySelectorAll('.jc')[1], r = c.getBoundingClientRect(); for (let y = r.top + 10; y < Math.min(r.bottom, innerHeight); y += 12) for (let x = r.left + 6; x < r.right; x += 12) { const e = document.elementFromPoint(x, y); if (e && c.contains(e)) return [x, y]; } return null; }); if (!pt) note(tag, 'a side card has no clickable area'); else await p.mouse.click(pt[0], pt[1]); await p.waitForTimeout(100);
      if (await idx() !== 1) note(tag, 'clicking a side card does not select it');
      await p.keyboard.press('Tab'); const foc = await p.evaluate(() => [...document.querySelectorAll('.jc')].every((c) => c.tabIndex === 0)); if (!foc) note(tag, 'cards are not keyboard focusable');
      const links = await p.evaluate(() => [...document.querySelectorAll('nav a')].map((a) => a.getAttribute('href')));
      if (links.every((l) => l === '#')) note(tag, 'nav links are placeholders (#) — expected in a prototype');
    }
    await p.context().close();
  }

  // ───── MOBILE
  for (const [w, h] of [[390, 844], [360, 640], [430, 932], [320, 568]]) {
    const p = await open(D + '/mobile/index.html', { width: w, height: h }, { touch: 1 }); await p.waitForTimeout(1700);
    const tag = `mobile ${w}x${h}`;
    const m = await p.evaluate(() => { const c = document.querySelector('.jc:not(.peek):not(.peek2):not(.gone)'); const R = (e) => e.getBoundingClientRect();
      const cr = R(c), pic = R(c.querySelector('.pic')), run = R(c.querySelector('.run')), p2 = c.querySelector('p');
      return { card: [cr.top, cr.bottom], pic: pic.height, runBottom: run.bottom, cardBottom: cr.bottom, clip: c.scrollHeight - c.clientHeight, lit: c.classList.contains('lit'), foot: R(document.querySelector('footer')).top,
        connect: R(document.querySelector('header .btn')).height, tabs: R(document.querySelector('.tabs span')).height, over: document.documentElement.scrollWidth - innerWidth }; });
    if (m.pic < 140) note(tag, `picture squeezed to ${Math.round(m.pic)}px tall`);
    if (m.runBottom > m.cardBottom + 1 || m.clip > 1) note(tag, `card content overflows the card (${Math.round(m.clip)}px)`);
    if (!m.lit) note(tag, 'first card is not lit after load (seed did not land)');
    if (m.connect < 44) note(tag, `Connect button is ${Math.round(m.connect)}px tall (under 44)`);
    if (m.tabs < 44) note(tag, `filter tabs are ${Math.round(m.tabs)}px tall (under 44)`);
    await p.screenshot({ path: path.join(OUT, `mobile-${w}.png`) });
    if (w === 390) {
      const state = () => p.evaluate(() => ({ dots: [...document.querySelectorAll('#dots i')].findIndex((n) => n.classList.contains('on')), birds: [...document.querySelectorAll('.bird')].map((x) => getComputedStyle(x).opacity), seed: String(document.querySelectorAll('.seed').length), front: document.querySelector('.jc:not(.peek):not(.peek2):not(.gone) h3').textContent, lit: document.querySelector('.jc:not(.peek):not(.peek2):not(.gone)').classList.contains('lit') }));
      const swipe = async (dx) => { await p.mouse.move(195, 420); await p.mouse.down(); await p.mouse.move(195 + dx, 424, { steps: 5 }); await p.mouse.up(); };
      const t0 = Date.now(); await swipe(-140); await p.waitForFunction(() => document.querySelector('.jc:not(.peek):not(.peek2):not(.gone)').classList.contains('lit') && /Mint/.test(document.querySelector('.jc:not(.peek):not(.peek2):not(.gone) h3').textContent), null, { timeout: 5000 }).catch(() => note(tag, 'swipe never settles'));
      const dur = Date.now() - t0; if (dur > 1500) note(tag, `a swipe takes ${dur}ms before the next card is ready`); else console.log('swipe settles in', dur, 'ms');
      // impatient user: three quick swipes
      await swipe(-140); await p.waitForTimeout(120); await swipe(-140); await p.waitForTimeout(120); await swipe(-140); await p.waitForTimeout(2500);
      let s = await state(); console.log('after 1 + 3 quick swipes', JSON.stringify(s)); if (s.dots !== 4) note(tag, `quick swipes are dropped while the animation runs: expected card 5, on card ${s.dots + 1}`);
      for (let i = 0; i < 4; i++) { await swipe(-140); await p.waitForTimeout(1500); }
      s = await state(); if (s.dots !== 4) note(tag, 'cannot reach the last card'); if (s.birds.length || s.seed !== '0') note(tag, 'a bird or seed is left on screen after swiping');
      await swipe(-140); await p.waitForTimeout(600); await p.screenshot({ path: path.join(OUT, 'mobile-last.png') });
      for (let i = 0; i < 5; i++) { await swipe(140); await p.waitForTimeout(1500); }
      s = await state(); console.log('after swiping back', JSON.stringify(s)); if (s.dots !== 0) note(tag, 'cannot swipe back to the first card'); if (!s.lit) note(tag, 'card loses its lamp after swiping back');
      if (s.birds.length) note(tag, 'a bird is left on screen after swiping back');
      await p.screenshot({ path: path.join(OUT, 'mobile-back.png') });
      // short drag should not commit, vertical drag should not move the card sideways
      await swipe(-40); await p.waitForTimeout(600); if ((await state()).dots !== 0) note(tag, 'a 40px drag commits a swipe');
      const run = await p.$('.jc:not(.peek):not(.peek2):not(.gone) .run'); const cursor = await run.evaluate((e) => e.tagName + ' ' + getComputedStyle(e).cursor); if (!/^(BUTTON|A) /.test(cursor)) note(tag, `the card action is a ${cursor.split(' ')[0]}, not a button (not focusable, no press state)`);
    }
    await p.context().close();
  }
  { const p = await open(D + '/mobile/index.html', { width: 390, height: 844 }, { touch: 1, reduced: true }); await p.waitForTimeout(600);
    await p.evaluate(() => window.jebi.next()); await p.waitForTimeout(400);
    const ok = await p.evaluate(() => document.querySelector('.jc:not(.peek):not(.peek2):not(.gone) h3').textContent); if (!/Mint/.test(ok)) note('mobile reduced-motion', 'next card does not appear with reduced motion: ' + ok); await p.context().close(); }

  // ───── DECK: every step of every slide
  { const p = await open(D + '/deck/index.html', { width: 1920, height: 1080 }); await p.waitForTimeout(500);
    const steps = await p.$$eval('.slide', (s) => s.map((x) => Number(x.dataset.steps || 0)));
    for (let i = 0; i < steps.length; i++) for (let k = 0; k <= steps[i]; k++) {
      await p.evaluate(([i, k]) => window.deck.go(i, k), [i, k]); await p.waitForTimeout(1600);
      const r = await p.evaluate(() => { const sl = document.querySelector('.slide.on'); const cam = { left: 1459, top: 756, right: 1920, bottom: 1080 }; const out = [];
        const vis = (e) => { for (let n = e; n && n !== sl.parentElement; n = n.parentElement) { const c = getComputedStyle(n); if (c.display === 'none' || c.visibility === 'hidden' || Number(c.opacity) < 0.3) return false; } return true; };
        const leaf = [...sl.querySelectorAll('text, h1, h2, p, .tile, .ph, .lbl, .note, .kicker, .jc, rect, circle, .mono')].filter((e) => !e.closest('.bgimg') && vis(e));
        const rects = leaf.map((e) => ({ e, r: e.getBoundingClientRect() })).filter((x) => x.r.width > 2 && x.r.height > 2);
        for (const { e, r } of rects) { const name = (e.textContent || e.tagName).trim().slice(0, 28) || e.tagName;
          if (r.right > cam.left && r.bottom > cam.top && r.left < cam.right && r.top < cam.bottom && e.tagName !== 'rect') out.push('in camera zone: ' + name);
          if (r.right > 1921 || r.bottom > 1081 || r.left < -1) out.push('off canvas: ' + name);
          if (e.tagName === 'text' || e.tagName === 'P' || e.tagName === 'H2') { const fs = parseFloat(getComputedStyle(e).fontSize); if (fs < 18 && !e.closest('.jc')) out.push(`small text ${fs}px: ` + name); } }
        // text-on-text overlap
        const texts = rects.filter((x) => ['text', 'H2', 'P'].includes(x.e.tagName) || x.e.classList.contains('lbl') || x.e.classList.contains('ph') || x.e.classList.contains('kicker'));
        for (let a = 0; a < texts.length; a++) for (let b2 = a + 1; b2 < texts.length; b2++) { const A = texts[a].r, B = texts[b2].r; if (texts[a].e.contains(texts[b2].e) || texts[b2].e.contains(texts[a].e)) continue; const ox = Math.min(A.right, B.right) - Math.max(A.left, B.left), oy = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top); if (ox > 6 && oy > 8) out.push(`text overlap: "${texts[a].e.textContent.trim().slice(0, 22)}" × "${texts[b2].e.textContent.trim().slice(0, 22)}"`); }
        const h2 = sl.querySelector('h2'), fig = sl.querySelector('.fig'); if (h2 && fig && h2.getBoundingClientRect().bottom > fig.getBoundingClientRect().top - 8) out.push('headline runs into the figure');
        const words = [...sl.querySelectorAll('h1,h2')].map((x) => x.textContent.trim().split(/\s+/).length).reduce((a, c) => a + c, 0);
        return { out: [...new Set(out)], words }; });
      r.out.forEach((o) => note(`deck slide ${i + 1} step ${k}`, o)); if (r.words > 8) note(`deck slide ${i + 1}`, `headline is ${r.words} words`);
      await p.screenshot({ path: path.join(OUT, `deck-${String(i + 1).padStart(2, '0')}-${k}.png`) });
    }
    // navigation: forward through everything by key, then back
    await p.evaluate(() => window.deck.go(0, 0)); const total = steps.reduce((a, c) => a + c + 1, 0);
    for (let i = 0; i < total + 2; i++) await p.keyboard.press('ArrowRight'); let at = await p.evaluate(() => location.hash); if (at !== `#${steps.length}.${steps[steps.length - 1]}`) note('deck', 'forward navigation ends at ' + at);
    for (let i = 0; i < total + 2; i++) await p.keyboard.press('ArrowLeft'); at = await p.evaluate(() => location.hash); if (at !== '#1.0') note('deck', 'back navigation ends at ' + at);
    console.log('deck keypresses for a full run:', total - 1);
    await p.context().close(); }

  await b.close();
  console.log('\nISSUES (' + issues.length + ')\n' + issues.join('\n'));
})();
