// Renders www/og.png, the card a link to the page unfolds into (1200x630, the 1.91:1 that LinkedIn
// asks for): `node og.mjs` after changing the wording here or the pen in favicon.svg. The head of
// www/index.html points og:image and twitter:image at it, and web/units.test.mjs holds it to those
// sizes.
import { readFile, writeFile } from "node:fs/promises";

import { chromium } from "playwright";

const WWW = new URL("./www/", import.meta.url);
const font = async (pkg, file) =>
  `data:font/woff2;base64,${(await readFile(new URL(`node_modules/@fontsource/${pkg}/files/${file}`, import.meta.url))).toString("base64")}`;
const pen = await readFile(new URL("favicon.svg", WWW), "utf8");

const card = `<!doctype html><meta charset="utf-8">
<style>
  @font-face { font-family: Hand; src: url(${await font("caveat", "caveat-latin-700-normal.woff2")}) format("woff2"); }
  @font-face { font-family: Sans; font-weight: 500; src: url(${await font("inter", "inter-latin-500-normal.woff2")}) format("woff2"); }
  @font-face { font-family: Mono; src: url(${await font("jetbrains-mono", "jetbrains-mono-latin-400-normal.woff2")}) format("woff2"); }
  html, body { margin: 0; width: 1200px; height: 630px; }
  body {
    box-sizing: border-box; padding: 58px 72px; display: flex; flex-direction: column; justify-content: center;
    gap: 26px; background: #fff5b4; color: #16181d; position: relative; overflow: hidden;
    /* The pad's rules and margin, as on the icon (favicon.svg), pale enough to write over. */
    background-image:
      linear-gradient(#e08a80 0 0),
      linear-gradient(#a8cbec 0 0), linear-gradient(#a8cbec 0 0), linear-gradient(#a8cbec 0 0),
      linear-gradient(#a8cbec 0 0), linear-gradient(#a8cbec 0 0);
    background-repeat: no-repeat;
    background-size: 3px 100%, 100% 2px, 100% 2px, 100% 2px, 100% 2px;
    background-position: 44px 0, 0 96px, 0 214px, 0 332px, 0 450px;
  }
  .mark { display: flex; align-items: center; gap: 34px; }
  .mark img { width: 132px; height: 132px; border-radius: 28px; box-shadow: 0 10px 26px #b9a95a66; }
  h1 { margin: 0; font: 148px/0.86 Hand; color: #b3261e; letter-spacing: 1px; }
  .swash { display: block; width: 470px; height: 18px; margin: 10px 0 0 6px; }
  p { margin: 0; max-width: 900px; font: 500 40px/1.24 Sans; color: #2c3242; }
  .chips { display: flex; gap: 14px; font: 25px Mono; color: #3d4350; }
  .chips span { padding: 11px 20px; border-radius: 12px; background: #ffffffcc; }
  .where { position: absolute; right: 72px; bottom: 36px; font: 27px Mono; color: #7d6f3d; }
</style>
<div class="mark">
  <img alt="" src="data:image/svg+xml;base64,${Buffer.from(pen).toString("base64")}">
  <div>
    <h1>Penelope</h1>
    <svg class="swash" viewBox="0 0 470 18" fill="none" aria-hidden="true">
      <path d="M5 12C96 4 232 3 465 9" stroke="#b3261e" stroke-width="7" stroke-linecap="round" opacity=".55"/>
    </svg>
  </div>
</div>
<p>Meeting notes, recorded and written in your browser.</p>
<div class="chips"><span>records</span><span>names the speakers</span><span>writes the minutes</span></div>
<div class="where">penelope.ink</div>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(card, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await writeFile(new URL("og.png", WWW), await page.screenshot({ type: "png" }));
} finally {
  await browser.close();
}