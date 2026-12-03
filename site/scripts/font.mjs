// Builds src/fonts/lexend-latin-var.woff2: the repo's Lexend variable font, cut to the latin range
// and to weights 300-700 (brief 3.2 and 3.9). Run it again only when the source font changes:
//
//   npm run font
//
// Source: branding/Lexend_variable.ttf (Lexend, SIL Open Font License).

import subsetFont from 'subset-font';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '../branding/Lexend_variable.ttf');
const out = resolve(here, '../src/fonts/lexend-latin-var.woff2');

// The same latin range Google Fonts and Fontsource use.
const ranges = [
  [0x20, 0x7e], [0xa0, 0xff], [0x131, 0x131], [0x152, 0x153], [0x2bb, 0x2bc], [0x2c6, 0x2c6],
  [0x2da, 0x2da], [0x2dc, 0x2dc], [0x304, 0x304], [0x308, 0x308], [0x329, 0x329], [0x2000, 0x206f],
  [0x20ac, 0x20ac], [0x2122, 0x2122], [0x2191, 0x2191], [0x2193, 0x2193], [0x2212, 0x2212],
  [0x2215, 0x2215], [0xfeff, 0xfeff], [0xfffd, 0xfffd],
];
let text = '';
for (const [a, b] of ranges) for (let c = a; c <= b; c++) text += String.fromCodePoint(c);

const woff2 = await subsetFont(readFileSync(src), text, {
  targetFormat: 'woff2',
  variationAxes: { wght: { min: 300, max: 700 } },
});
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, woff2);
console.log(`lexend-latin-var.woff2: ${woff2.length} bytes`);
