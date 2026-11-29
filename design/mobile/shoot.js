// node design/mobile/shoot.js — storyboard of the swipe at phone size.
const { chromium, devices } = require('playwright'); const path = require('path'); const fs = require('fs');
(async () => {
  const out = path.join(__dirname, 'previews'); fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('file://' + path.join(__dirname, 'index.html') + '?slow=8'); await p.evaluate(() => document.fonts.ready);
  const shot = (n) => p.screenshot({ path: path.join(out, n + '.png') });
  await p.waitForTimeout(300 + 8 * 1400); await shot('1-idle');
  // mid-drag
  await p.mouse.move(280, 420); await p.mouse.down(); await p.mouse.move(150, 425, { steps: 4 }); await shot('2-drag'); await p.mouse.up();
  await p.waitForTimeout(8 * 110); await shot('3-fold');       // card folding into the tag
  await p.waitForTimeout(8 * 130); await shot('4-fly');        // tag flies off; next card rises
  await p.waitForTimeout(8 * 230); await shot('5-seed');       // incoming swallow drops the seed
  await p.waitForTimeout(8 * 900); await shot('6-next');
  if (errs.length) console.log('ERRORS', errs);
  await b.close();
})();
