// Rasterises the logo SVGs: app icon, favicon PNGs, extension icon sizes. Run after build.py.
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
(async () => {
  const b = await chromium.launch();
  const shot = async (svgFile, size, out) => {
    const p = await b.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const svg = fs.readFileSync(path.join(__dirname, svgFile), 'utf8').replace(/width="[\d.]+" height="[\d.]+"/, `width="${size}" height="${size}"`);
    await p.setContent(`<body style="margin:0;background:transparent">${svg}</body>`);
    await p.screenshot({ path: path.join(__dirname, out), omitBackground: true }); await p.close();
  };
  fs.mkdirSync(path.join(__dirname, 'png'), { recursive: true });
  await shot('jebi-mark-square.svg', 1024, 'png/app-icon-1024.png');
  await shot('jebi-mark.svg', 1024, 'png/mark-1024.png');
  await shot('jebi-mark.svg', 512, 'png/mark-512.png');
  for (const s of [16, 32, 48]) await shot('favicon.svg', s, `png/favicon-${s}.png`);
  for (const s of [96, 128, 180, 192]) await shot('jebi-mark.svg', s, `png/icon-${s}.png`);
  await b.close();
})();
