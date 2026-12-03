// Payload budgets for the built landing page (directory/public) (brief 3.9, acceptance criterion 10), measured as brotli. Exits 1 when
// any line is over budget, so `npm run build` (and CI) fails.
//
//   node scripts/budget.mjs [distDir]

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { brotliCompressSync, constants } from 'node:zlib';
import { resolve, dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(process.argv[2] || resolve(here, '../../directory/public'));
const KB = 1024;

const br = (file) =>
  brotliCompressSync(readFileSync(file), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: 0 },
  }).length;

const assets = existsSync(join(dist, 'assets')) ? readdirSync(join(dist, 'assets')) : [];
const pick = (re) => assets.filter((f) => re.test(f)).map((f) => join(dist, 'assets', f));

/** A JS chunk plus every chunk it imports statically, once each. */
function closure(files, seen = new Set()) {
  for (const f of files) {
    if (seen.has(f)) continue;
    seen.add(f);
    const src = readFileSync(f, 'utf8');
    const deps = [...src.matchAll(/(?:import|from)\s*["']\.\/([^"']+\.js)["']/g)].map((m) => join(dirname(f), m[1]));
    closure(deps.filter(existsSync), seen);
  }
  return seen;
}

const html = join(dist, 'index.html');
const landing = pick(/^landing-.*\.js$/);
const font = pick(/^lexend-latin-var-.*\.woff2$/);
const hero3d = pick(/^hero3d-.*\.js$/);

const landingSet = closure(landing);
const heroSet = closure(hero3d);
for (const f of landingSet) heroSet.delete(f); // shared code is already on the critical path

const sum = (files) => [...files].reduce((n, f) => n + br(f), 0);
const rows = [];
const line = (name, bytes, budget, note = '') => rows.push({ name, bytes, budget, note });

const htmlB = existsSync(html) ? br(html) : 0;
const fontB = sum(font);
const landingB = sum(landingSet);
const heroB = sum(heroSet);
line('index.html (inline CSS, logo, poster)', htmlB, 25 * KB);
line('Lexend latin variable woff2', fontB, 44 * KB, 'brief: about 40 KB');
line('landing.js (+ static imports)', landingB, 25 * KB, [...landingSet].map((f) => basename(f)).join(', '));
line('Critical path total', htmlB + fontB + landingB, 100 * KB);
line('hero3d.js (+ its own chunks)', heroB, 160 * KB, [...heroSet].map((f) => basename(f)).join(', '));
line('Whole page, fully scrolled', htmlB + fontB + landingB + heroB, 330 * KB);

let failed = false;
const pad = (s, n) => String(s).padEnd(n);
console.log('\nPayload budget (brotli, quality 11) for ' + dist);
for (const r of rows) {
  const over = r.bytes > r.budget;
  if (over) failed = true;
  console.log(
    `${over ? 'OVER' : ' ok '}  ${pad(r.name, 40)} ${pad((r.bytes / KB).toFixed(1) + ' KB', 10)} / ${(r.budget / KB).toFixed(0)} KB  ${r.note}`,
  );
}
if (!landing.length || !existsSync(html)) {
  console.error('the output folder is missing index.html or the landing chunk');
  failed = true;
}
// The page must never reference a .wasm file.
const page = existsSync(html) ? readFileSync(html, 'utf8') : '';
if (/\.wasm/.test(page)) {
  console.error('index.html references a .wasm file');
  failed = true;
}
if (failed) {
  console.error('\nA payload budget is exceeded.');
  process.exit(1);
}
