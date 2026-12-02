/**
 * Renders the app icon's SVG source to the 1024 px PNG that `npx tauri icon` needs, in the
 * installed Microsoft Edge (Playwright channel "msedge"; no browser download).
 *
 *   node scripts/render-icon.mjs [in.svg] [out.png] [previewDir]
 *   npx tauri icon src-tauri/icons/icon-source.png
 *
 * Android's adaptive icon (`--android-foreground <out.png>` as the 4th argument instead of a
 * previewDir): the art alone (no background square or rim), scaled into Android's safe zone so a
 * circle or squircle mask never clips it; the launcher's background colour comes from
 * `ic_launcher_background` (the icon's dark colour). `scripts/android-icon.py` writes the sizes.
 *
 * With a previewDir it also writes the icon at 256, 48 and 24 px on a light and a dark strip, to
 * check it still reads at taskbar size.
 */
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = process.argv[2] || "src-tauri/icons/icon-source.svg";
const out = process.argv[3] || "src-tauri/icons/icon-source.png";
const previewDir = process.argv[4];
const svg = readFileSync(src, "utf8");
const browser = await chromium.launch({ channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.locator("svg").screenshot({ path: out, omitBackground: true });
  if (previewDir === "--android-foreground") {
    const fg = svg
      .replace(/<rect id="bg-fill"[^>]*\/>/, "")
      .replace(/<rect id="bg-rim"[^>]*\/>/, "")
      .replace(/(<svg[^>]*>)/, '$1<g transform="translate(512 512) scale(0.6) translate(-512 -512)">')
      .replace(/<\/svg>\s*$/, "</g></svg>");
    await page.setContent(`<html><body style="margin:0;background:transparent">${fg}</body></html>`);
    await page.locator("svg").screenshot({ path: process.argv[5], omitBackground: true });
  } else if (previewDir) {
    const uri = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    const strip = (bg) => `<div style="display:flex;gap:28px;align-items:center;padding:24px;background:${bg}">${[256, 48, 24].map((s) => `<img src="${uri}" width="${s}" height="${s}">`).join("")}</div>`;
    await page.setViewportSize({ width: 460, height: 620 });
    await page.setContent(`<html><body style="margin:0">${strip("#f3f3f3")}${strip("#202020")}</body></html>`);
    await page.screenshot({ path: join(previewDir, "icon-preview.png"), fullPage: true });
  }
} finally {
  await browser.close();
}
console.log(`wrote ${out}`);
