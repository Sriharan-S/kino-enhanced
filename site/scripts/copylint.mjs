// Copy lint for the built pages (brief 1.4 "Voice" and "Never claim", acceptance criterion 21).
// Checks every word a visitor or a crawler can read: text, alt, aria-label, title and meta content.
//
//   node scripts/copylint.mjs [distDir]

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(process.argv[2] || resolve(here, '../../directory/public'));

// The house list of words Kino's copy never uses, plus British spellings. "Kino Enhanced" (the project's
// name) is taken out of the text before this check.
const BANNED = ['seamless', 'robust', 'powerful', 'leverage', 'empower', 'enhance', 'optimize', 'optimise', 'elevate', 'streamline', 'intuitive', 'effortless', 'delve'];
const NAME = /kino[\s-]enhanced/gi;

// Claims Kino must never make, each with the only phrasings that are allowed.
const CLAIMS = [
  { re: /app store|google play|play store|microsoft store/gi, allow: [], why: 'a store listing' },
  { re: /download for (mac|macos|linux)/gi, allow: [], why: 'an app that does not exist' },
  { re: /\blinux\b/gi, allow: [/is there a linux app\? planned/gi], why: 'Linux, except as planned' },
  { re: /\baccounts?\b/gi, allow: [/\bno account\b/gi, /do i need an account\?/gi], why: 'accounts' },
  { re: /\bstream(s|ing|ed)?\b/gi, allow: [/never uploads or streams/gi, /does kino stream or upload my video\?/gi], why: 'video streaming' },
  { re: /screen[\s-]?shar/gi, allow: [], why: 'screen sharing' },
  { re: /nothing leaves your device/gi, allow: [], why: '"nothing leaves your device" (file names and lengths, chat and GIFs do travel)' },
  { re: /\balways\b/gi, allow: [], why: '"always"' },
  { re: /\brooms?\b/gi, allow: [/living room/gi], why: '"room" (Kino calls them screens)' },
  // The old app's facts, none of which are true of this Kino.
  { re: /syncplay|android tv|altstore|\bagpl\b|affero|opensubtitles|iphone|ipad|\bios\b|exoplayer|kiteplayer|material you|side-by-side/gi, allow: [], why: 'the old app' },
];

// Links that must not appear anywhere in the markup: the old app and invite pages, the old repo. (kino.sriharan.me
// is this site since 2026-12-07; the app is app.kino.sriharan.me.)
const DEAD_LINKS = /github\.com\/Sriharan-S\/kino(?![\w-])|href="\/app\/|href="\/join\//gi;
// Downloads and release info come from this site (/get/, owner decision 2026-12-08), never from GitHub directly.
const GITHUB_DOWNLOADS = /github\.com\/[^"'\s]*\/releases\/(?:latest\/)?download|api\.github\.com/gi;

function readable(html) {
  const attrs = [...html.matchAll(/\s(?:alt|aria-label|title|content)="([^"]*)"/g)].map((m) => m[1]);
  const title = [...html.matchAll(/<title>([^<]*)<\/title>/g)].map((m) => m[1]);
  const body = html
    .replace(/<script[\s\S]*?<\/script>/g, (s) => (s.includes('application/ld+json') ? s.replace(/<[^>]+>/g, ' ') : ' '))
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/g, (s) => [...s.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join(' '))
    .replace(/<[^>]+>/g, ' ');
  return [...title, ...attrs, body]
    .join('\n')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

let failures = 0;
for (const file of ['index.html', '404.html', 'download.html']) {
  const p = join(dist, file);
  if (!existsSync(p)) continue;
  const raw = readFileSync(p, 'utf8');
  const dead = raw.match(DEAD_LINKS);
  if (dead) {
    failures++;
    console.error(`${file}: dead or old link(s): ${[...new Set(dead)].join(', ')}`);
  }
  const direct = raw.match(GITHUB_DOWNLOADS);
  if (direct) {
    failures++;
    console.error(`${file}: a download from GitHub instead of /get/: ${[...new Set(direct)].join(', ')}`);
  }
  const text = readable(raw).replace(NAME, 'Kino');
  for (const w of BANNED) {
    const m = text.match(new RegExp('\\b' + w, 'gi'));
    if (m) {
      failures++;
      console.error(`${file}: banned word "${w}" (${m.length}x)`);
    }
  }
  for (const c of CLAIMS) {
    let rest = text;
    for (const a of c.allow) rest = rest.replace(a, ' ');
    const m = rest.match(c.re);
    if (m) {
      failures++;
      const at = rest.search(c.re);
      console.error(`${file}: ${c.why}: "${rest.slice(Math.max(0, at - 50), at + 50).trim()}"`);
    }
  }
}
// The facts the landing page must state: the video is never uploaded, YouTube plays through YouTube's
// own player, the licence, and that Linux is only planned (Kino for Android exists since 0.1.0, 2026-12-08).
const page = existsSync(join(dist, 'index.html')) ? readable(readFileSync(join(dist, 'index.html'), 'utf8')) : '';
for (const must of [/never uploads or streams it/i, /YouTube's official player/i, /GNU GPL, version 3 or later/i, /Is there a Linux app\?\W+Planned/i]) {
  if (!must.test(page)) {
    failures++;
    console.error(`index.html: missing required line ${must}`);
  }
}
if (failures) {
  console.error(`\nCopy lint: ${failures} problem(s).`);
  process.exit(1);
}
console.log('Copy lint: clean.');
