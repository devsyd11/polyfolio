// Export PNGs of the logo from the SVGs in assets/logo, using the same
// headless browser polyfolio uses.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { findBrowser } from '../src/capture.js';

const dir = new URL('../assets/logo/', import.meta.url);
const svg = (name) => `data:image/svg+xml;base64,${readFileSync(new URL(name, dir)).toString('base64')}`;
const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true });
const page = await browser.newPage();

async function shoot(file, width, height, html) {
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.setContent(`<!DOCTYPE html><html><body style="margin:0">${html}</body></html>`, { waitUntil: 'load' });
  await page.screenshot({ path: fileURLToPath(new URL(file, dir)), omitBackground: true, clip: { x: 0, y: 0, width, height } });
  console.log(`wrote assets/logo/${file}`);
}

for (const s of [512, 256, 128, 64, 32]) {
  await shoot(`polyfolio-icon-${s}.png`, s, s, `<img src="${svg('polyfolio-icon.svg')}" width="${s}" height="${s}" style="display:block">`);
}
await shoot('polyfolio-logo.png', 768, 256, `<img src="${svg('polyfolio-logo.svg')}" width="768" height="256" style="display:block">`);
await shoot('polyfolio-logo-light.png', 768, 256, `<img src="${svg('polyfolio-logo-light.svg')}" width="768" height="256" style="display:block">`);
// GitHub social preview (Settings → Social preview): 1280 × 640.
await shoot('social-preview.png', 1280, 640, `
  <div style="width:1280px;height:640px;background:#08080c;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px;font-family:'Segoe UI',system-ui,sans-serif">
    <img src="${svg('polyfolio-logo.svg')}" width="768" height="256">
    <div style="color:#c9ced6;font-size:30px;text-align:center;line-height:1.4">Turn a portfolio website into one file:<br>
      <span style="color:#fb923c">a photo</span>, <span style="color:#f43f5e">a resume</span>, <span style="color:#22d3ee">a web page</span> and <span style="color:#a3e635">an archive</span>.</div>
  </div>`);
await browser.close();
