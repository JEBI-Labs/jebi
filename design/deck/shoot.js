// Renders every step of every slide to design/deck/previews. Needs Playwright with Chromium.
// node design/deck/shoot.js [slide numbers, e.g. 5,13]
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
(async () => {
  const only = process.argv[2]?.split(',').map(Number), out = path.join(__dirname, 'previews');
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const url = 'file://' + path.join(__dirname, 'index.html');
  await page.goto(url);
  const steps = await page.$$eval('.slide', (els) => els.map((el) => Number(el.dataset.steps || 0)));
  for (let s = 1; s <= steps.length; s++) {
    if (only && !only.includes(s)) continue;
    for (let k = 0; k <= steps[s - 1]; k++) {
      await page.goto(`${url}?${s}.${k}#${s}.${k}`);
      await page.waitForTimeout(s === 13 ? 3000 : 1500); // the stamps on 13 run for about 2.7 s
      await page.screenshot({ path: path.join(out, `${String(s).padStart(2, '0')}-${k}.png`) });
    }
  }
  await browser.close();
})();
