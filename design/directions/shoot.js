// node design/directions/shoot.js [a b c] — screenshots each sheet of each direction into design/previews/
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const dirs = process.argv.slice(2).length ? process.argv.slice(2) : ['a', 'b', 'c'];
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: Number(process.env.DSF || 2) });
  for (const d of dirs) {
    await page.goto('file://' + path.join(__dirname, 'index.html') + '?d=' + d);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const bad = await page.$$eval('.sw em.bad', (els) => els.map((e) => e.parentElement.textContent));
    if (bad.length) console.log(d, 'contrast below target:', bad);
    for (const [id, name] of [['s1', 'identity'], ['s2', 'card'], ['s3', 'hero'], ['s4', 'slide'], ['s5', 'alt-mode']]) {
      await (await page.$('#' + id)).screenshot({ path: path.join(__dirname, '..', 'previews', `${d}-${name}.png`) });
    }
  }
  await browser.close();
})();
