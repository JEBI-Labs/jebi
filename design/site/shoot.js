// node design/site/shoot.js — desktop and phone captures of the landing page.
const { chromium, devices } = require('playwright'); const path = require('path'); const fs = require('fs');
(async () => {
  const out = path.join(__dirname, 'previews'); fs.mkdirSync(out, { recursive: true }); const url = 'file://' + path.join(__dirname, 'index.html');
  const b = await chromium.launch();
  let p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await p.goto(url); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1600);
  await p.screenshot({ path: path.join(out, 'desktop.png') });
  await p.keyboard.press('ArrowRight'); await p.waitForTimeout(700); await p.screenshot({ path: path.join(out, 'desktop-next.png') });
  await p.screenshot({ path: path.join(out, 'desktop-full.png'), fullPage: true });
  const ctx = await b.newContext({ ...devices['iPhone 13'] }); p = await ctx.newPage();
  await p.goto(url); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1600); await p.screenshot({ path: path.join(out, 'phone.png') });
  await b.close();
})();
