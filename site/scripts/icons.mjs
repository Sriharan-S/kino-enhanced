// Renders the fixed brand tile and the share image into public/ (brief 3.1):
//
//   favicon.svg           branding/kino-logo.svg, unchanged (the fixed brand tile)
//   apple-touch-icon.png  180 x 180, the same tile full bleed (iOS rounds the corners itself)
//   og.png                1200 x 630, <= 120 KB: the hero poster with "Different screens. Same second."
//
//   npm run icons
//
// Rendering: @resvg/resvg-js. Text is turned into outlines with harfbuzzjs from the repo's Lexend
// variable font at the exact weights, so no system font is involved and nothing depends on how
// the renderer handles variable fonts.

import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { Blob, Face, Font, Buffer, shape, Variation } from 'harfbuzzjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOGO_FILE, defsSvg, posterSvg } from './markup.mjs';
import { SCREENS, LABELS, bezelRect, VIEW_W } from '../src/composition.js';

const here = dirname(fileURLToPath(import.meta.url));
const pub = resolve(here, '../public');
const FONT = resolve(here, '../branding/Lexend_variable.ttf');
mkdirSync(pub, { recursive: true });

const render = (svg, width) =>
  new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: false }, shapeRendering: 2 })
    .render()
    .asPng();

// ---- text as outlines ---------------------------------------------------------------------------
const face = new Face(new Blob(readFileSync(FONT)));
const r1 = (v) => Math.round(v * 100) / 100;
function text(str, { x, y, size, weight = 400, fill, tracking = 0, anchor = 'start' }) {
  const font = new Font(face);
  font.setVariations([new Variation('wght', weight)]);
  const buf = new Buffer();
  buf.addText(str);
  buf.guessSegmentProperties();
  shape(font, buf);
  const infos = buf.getGlyphInfos();
  const pos = buf.getGlyphPositions();
  const s = size / face.upem;
  let width = 0;
  for (let i = 0; i < infos.length; i++) width += pos[i].xAdvance * s + (i < infos.length - 1 ? tracking : 0);
  let pen = anchor === 'middle' ? x - width / 2 : x;
  let out = '';
  for (let i = 0; i < infos.length; i++) {
    const d = font.glyphToPath(infos[i].codepoint);
    if (d) out += `<path transform="translate(${r1(pen + pos[i].xOffset * s)} ${r1(y - pos[i].yOffset * s)}) scale(${r1(s * 1e4) / 1e4} ${-r1(s * 1e4) / 1e4})" d="${d}"/>`;
    pen += pos[i].xAdvance * s + tracking;
  }
  return `<g fill="${fill}">${out}</g>`;
}

// ---- favicon.svg: the brand tile as it is ------------------------------------------------------
const logo = readFileSync(LOGO_FILE, 'utf8');
writeFileSync(resolve(pub, 'favicon.svg'), logo);

// ---- apple-touch-icon.png: the tile, full bleed ------------------------------------------------
const tile = logo.replace(/<rect([^>]*?)\srx="[^"]*"/, '<rect$1');
const touch = await sharp(render(tile, 180)).png({ compressionLevel: 9, palette: true, quality: 90 }).toBuffer();
writeFileSync(resolve(pub, 'apple-touch-icon.png'), touch);

// ---- og.png: the line on the left, the hero composition on the right --------------------------
const W = 1200, H = 630;
const PX = 640, PY = 128, PW = 520; // where the 480 x 360 poster goes
const k = PW / VIEW_W;
const poster = posterSvg({ labels: false, id: 'og-poster' })
  .replace(/<svg class="poster" id="og-poster"/, `<svg x="${PX}" y="${PY}" width="${PW}" height="${r1(PW * 0.75)}"`)
  .replace(' aria-hidden="true" focusable="false"', '');
let labels = '';
SCREENS.forEach((s, i) => {
  const r = bezelRect(i);
  const ly = r.y + r.h + (s.kind === 'tv' ? 14 : s.kind === 'laptop' ? 12 : 6) + 9;
  labels += text(LABELS[i], { x: PX + (r.x + r.w / 2) * k, y: PY + ly * k, size: 11 * k, weight: 600, fill: '#CAC4CF', anchor: 'middle' });
});
const defs = defsSvg().replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
const brandTile = logo
  .replace(/^<svg[^>]*>/, '<svg x="72" y="64" width="64" height="64" viewBox="0 0 256 256">')
  .replace(/<title>[^<]*<\/title>/, '');
const og = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
${defs}
<rect width="${W}" height="${H}" fill="#141218"/>
${brandTile}
${text('Kino', { x: 152, y: 108, size: 34, weight: 600, fill: '#E6E1E9' })}
${text('Different screens.', { x: 72, y: 296, size: 64, weight: 600, fill: '#E6E1E9', tracking: -1.28 })}
${text('Same second.', { x: 72, y: 372, size: 64, weight: 600, fill: '#E6E1E9', tracking: -1.28 })}
${text('Watch together, in sync.', { x: 72, y: 448, size: 26, weight: 400, fill: '#CAC4CF' })}
${text('kino-directory.srie.workers.dev', { x: 72, y: 566, size: 22, weight: 500, fill: '#CFBDFF' })}
${poster}
${labels}
</svg>`;
let png = await sharp(render(og, W)).png({ compressionLevel: 9, palette: true, quality: 92, effort: 10 }).toBuffer();
if (png.length > 120 * 1024) {
  png = await sharp(render(og, W)).png({ compressionLevel: 9, palette: true, colours: 128, effort: 10 }).toBuffer();
}
writeFileSync(resolve(pub, 'og.png'), png);

console.log(`favicon.svg ${logo.length} B, apple-touch-icon.png ${touch.length} B, og.png ${png.length} B`);
if (png.length > 120 * 1024) {
  console.error('og.png is over 120 KB');
  process.exit(1);
}
