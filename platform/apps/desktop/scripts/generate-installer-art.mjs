#!/usr/bin/env node
/**
 * Generates crisp 2x HiDPI Windows NSIS installer bitmaps (24-bit uncompressed BMP)
 * matching Snezhok's visual language using headless Chromium + real Onest/Unbounded fonts.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, "..");
const platformDir = path.resolve(desktopDir, "..", "..");
const fontsDir = path.join(platformDir, "apps", "web", "src", "fonts");
const outDir = path.join(desktopDir, "src-tauri", "nsis");
const require = createRequire(import.meta.url);
const sharp = require(path.join(platformDir, "node_modules", "sharp"));

fs.mkdirSync(outDir, { recursive: true });

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "/home/merchedits/.cache/ms-playwright/chromium-1223/chrome-linux64/chrome",
    "/home/merchedits/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("Could not locate Chromium binary for rendering installer art");
}

function fontDataUrl(filename) {
  const bytes = fs.readFileSync(path.join(fontsDir, filename));
  return `data:font/woff2;base64,${bytes.toString("base64")}`;
}

const fontFacesCss = `
@font-face {
  font-family: 'Unbounded';
  font-style: normal;
  font-weight: 400 900;
  src: url('${fontDataUrl("unbounded-latin.woff2")}') format('woff2');
}
@font-face {
  font-family: 'Onest';
  font-style: normal;
  font-weight: 400 800;
  src: url('${fontDataUrl("onest-latin.woff2")}') format('woff2');
}
`;

const mascotSvg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="100%" height="100%">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#E3D2FF"/>
      <stop offset="100%" stop-color="#C8AEFF"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="32" fill="url(#bg)"/>
  <path d="M29 65c0-10 0-29 6-36 4-4 18 5 24 9 6-1 11-1 16 0 6-5 18-12 22-8 6 6 6 23 5 35 4 9 3 20-4 26-6 7-15 9-27 10l-10 10c-2 2-4 1-4-2v-8C38 100 25 90 26 77c0-4 1-8 3-12Z" fill="#FFFCF6" stroke="#251D30" stroke-width="4.5" stroke-linejoin="round"/>
  <path d="M32 63c0-9 1-26 5-30 3-1 14 6 18 9-5 12-12 17-23 21Z" fill="#A989EA"/>
  <circle cx="49" cy="73" r="4" fill="#251D30"/>
  <circle cx="82" cy="73" r="4" fill="#251D30"/>
  <path d="M61 78c0-3 9-3 9 0 0 2-3 4-4.5 4S61 80 61 78Z" fill="#B9446C"/>
  <path d="M58 84c2 4 6 4 7.5 0 2 4 6 4 8 0" stroke="#251D30" stroke-width="2.4" fill="none" stroke-linecap="round"/>
</svg>
`;

const sidebarHtml = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
${fontFacesCss}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 382px;
  height: 724px;
  overflow: hidden;
  background: #12101A;
  font-family: 'Onest', sans-serif;
  -webkit-font-smoothing: antialiased;
}
.canvas {
  position: relative;
  width: 382px;
  height: 724px;
  background:
    radial-gradient(310px 310px at 50% 34%, rgba(170, 151, 255, 0.24) 0%, rgba(108, 80, 203, 0.09) 46%, rgba(18, 16, 26, 0) 74%),
    linear-gradient(172deg, #151221 0%, #1A162B 48%, #0E0C15 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding: 58px 28px 42px;
}
.dots {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(rgba(255, 255, 255, 0.085) 1.2px, transparent 1.2px);
  background-size: 18px 18px;
  -webkit-mask-image: radial-gradient(ellipse 85% 60% at 50% 36%, black 0%, rgba(0,0,0,0.4) 55%, transparent 90%);
  pointer-events: none;
}
.ring-outer {
  position: absolute;
  width: 286px;
  height: 286px;
  border-radius: 50%;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  border: 1px solid rgba(216, 196, 255, 0.075);
  pointer-events: none;
}
.ring-inner {
  position: absolute;
  width: 214px;
  height: 214px;
  border-radius: 50%;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  border: 1px solid rgba(216, 196, 255, 0.14);
  pointer-events: none;
}
.icon-stage {
  position: relative;
  width: 152px;
  height: 152px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.edge-line {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 1px;
  background: linear-gradient(180deg, rgba(216, 196, 255, 0.10) 0%, rgba(216, 196, 255, 0.22) 45%, rgba(216, 196, 255, 0.08) 100%);
}
.top-mark {
  position: relative;
  z-index: 2;
  font-family: 'Onest', sans-serif;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: rgba(216, 196, 255, 0.52);
}
.hero {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: -18px;
}
.icon-frame {
  position: relative;
  z-index: 2;
  width: 152px;
  height: 152px;
  padding: 7px;
  border-radius: 41px;
  background: linear-gradient(155deg, rgba(235, 224, 255, 0.24), rgba(108, 80, 203, 0.12));
  box-shadow:
    0 26px 56px rgba(0, 0, 0, 0.56),
    0 0 0 1px rgba(216, 196, 255, 0.18),
    inset 0 1px 0 rgba(255, 255, 255, 0.24);
}
.icon-inner {
  width: 138px;
  height: 138px;
  border-radius: 35px;
  overflow: hidden;
}
.brand {
  margin-top: 38px;
  font-family: 'Unbounded', sans-serif;
  font-size: 27px;
  font-weight: 600;
  letter-spacing: 0.09em;
  color: #FAF8FF;
}
.divider {
  margin-top: 16px;
  width: 30px;
  height: 2px;
  border-radius: 2px;
  background: linear-gradient(90deg, rgba(170, 151, 255, 0.3), #AA97FF, rgba(170, 151, 255, 0.3));
}
.subtitle {
  margin-top: 15px;
  font-family: 'Onest', sans-serif;
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: rgba(226, 216, 250, 0.66);
}
.footer-pill {
  position: relative;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 18px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.11);
}
.version-text {
  font-family: 'Onest', sans-serif;
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.10em;
  color: rgba(240, 236, 255, 0.78);
}
</style>
</head>
<body>
  <div class="canvas">
    <div class="dots"></div>
    <div class="edge-line"></div>
    <div class="top-mark">WINDOWS · X64</div>
    <div class="hero">
      <div class="icon-stage">
        <div class="ring-outer"></div>
        <div class="ring-inner"></div>
        <div class="icon-frame">
          <div class="icon-inner">${mascotSvg}</div>
        </div>
      </div>
      <div class="brand">SNEZHOK</div>
      <div class="divider"></div>
      <div class="subtitle">DESKTOP</div>
    </div>
    <div class="footer-pill">
      <span class="version-text">v3.0</span>
    </div>
  </div>
</body>
</html>`;

function buildHeaderHtml(sublabel, muted = false) {
  const accentColor = muted ? "#6B6778" : "#6C50CB";
  const shadowColor = muted ? "rgba(20, 18, 29, 0.10)" : "rgba(108, 80, 203, 0.22)";
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
${fontFacesCss}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 300px;
  height: 114px;
  overflow: hidden;
  background: #FFFFFF;
  font-family: 'Onest', sans-serif;
  -webkit-font-smoothing: antialiased;
}
.bar {
  width: 300px;
  height: 114px;
  background: #FFFFFF;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 15px;
  padding-right: 22px;
}
.copy {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}
.name {
  font-family: 'Unbounded', sans-serif;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: #14121D;
  line-height: 1.1;
}
.tag {
  font-family: 'Onest', sans-serif;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: ${accentColor};
  text-transform: uppercase;
  line-height: 1;
}
.badge {
  width: 66px;
  height: 66px;
  border-radius: 17px;
  overflow: hidden;
  box-shadow: 0 5px 14px ${shadowColor};
  flex-shrink: 0;
}
</style>
</head>
<body>
  <div class="bar">
    <div class="copy">
      <div class="name">SNEZHOK</div>
      <div class="tag">${sublabel}</div>
    </div>
    <div class="badge">${mascotSvg}</div>
  </div>
</body>
</html>`;
}

/**
 * Writes a classic 24-bit uncompressed bottom-up Windows BMP (BITMAPINFOHEADER, 40 bytes)
 * compatible with every Win32 LoadImage / NSIS MUI2 build without V4/V5 header quirks.
 */
async function pngToBmp24(pngPath, bmpPath) {
  const { data, info } = await sharp(pngPath)
    .flatten({ background: "#FFFFFF" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelArraySize = rowStride * height;
  const fileSize = 14 + 40 + pixelArraySize;

  const buf = Buffer.alloc(fileSize);
  // BITMAPFILEHEADER (14 bytes)
  buf.write("BM", 0, "ascii");
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(0, 6);
  buf.writeUInt32LE(54, 10);

  // BITMAPINFOHEADER (40 bytes)
  buf.writeUInt32LE(40, 14); // header size
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22); // positive = bottom-up DIB
  buf.writeUInt16LE(1, 26); // planes
  buf.writeUInt16LE(24, 28); // 24 bpp BGR
  buf.writeUInt32LE(0, 30); // BI_RGB (uncompressed)
  buf.writeUInt32LE(pixelArraySize, 34);
  buf.writeInt32LE(3780, 38); // ~96 DPI
  buf.writeInt32LE(3780, 42);
  buf.writeUInt32LE(0, 46);
  buf.writeUInt32LE(0, 50);

  for (let y = 0; y < height; y++) {
    const srcRow = (height - 1 - y) * width * 3;
    const dstRow = 54 + y * rowStride;
    for (let x = 0; x < width; x++) {
      const s = srcRow + x * 3;
      const d = dstRow + x * 3;
      buf[d] = data[s + 2]; // B
      buf[d + 1] = data[s + 1]; // G
      buf[d + 2] = data[s]; // R
    }
  }

  fs.writeFileSync(bmpPath, buf);
}

async function renderAsset(chromePath, html, width, height, basename, previewDir) {
  const tmpHtml = path.join(previewDir, `${basename}.html`);
  const tmpPng = path.join(previewDir, `${basename}.png`);
  const outBmp = path.join(outDir, `${basename}.bmp`);
  fs.writeFileSync(tmpHtml, html, "utf8");

  execFileSync(
    chromePath,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--disable-lcd-text",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      `--window-size=${width},${height}`,
      `--screenshot=${tmpPng}`,
      `file://${tmpHtml}`,
    ],
    { stdio: "pipe" },
  );

  await pngToBmp24(tmpPng, outBmp);
  const stat = fs.statSync(outBmp);
  console.log(`rendered ${basename}.bmp (${width}x${height}, ${stat.size} bytes) -> ${outBmp}`);
  return tmpPng;
}

const chromePath = findChrome();
const previewDir = fs.mkdtempSync(path.join(os.tmpdir(), "snezhok-nsis-art-"));

const sidebarPng = await renderAsset(chromePath, sidebarHtml, 382, 724, "sidebar", previewDir);
const headerPng = await renderAsset(chromePath, buildHeaderHtml("v3.0 · x64", false), 300, 114, "header", previewDir);
const unheaderPng = await renderAsset(chromePath, buildHeaderHtml("v3.0 · x64", true), 300, 114, "uninstaller-header", previewDir);

console.log(`PREVIEW_DIR=${previewDir}`);
console.log(`SIDEBAR_PNG=${sidebarPng}`);
console.log(`HEADER_PNG=${headerPng}`);
console.log(`UNHEADER_PNG=${unheaderPng}`);
