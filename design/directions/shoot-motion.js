const { chromium } = require('playwright'); const path = require('path');
(async () => { const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1600, height: 560 }, deviceScaleFactor: Number(process.env.DSF || 2) });
  const frames = [0.7, 1.3, 1.75, 2.9];
  for (const [i, t] of frames.entries()) { await p.goto('file://' + path.join(__dirname, 'motion.html') + '?t=' + t); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(150);
    await p.screenshot({ path: path.join(__dirname, '..', 'previews', `motion-${i + 1}.png`) }); }
  await b.close(); })();
