// Build-time SVG markup for the landing page: the shared logo definitions and the T0 poster.
// vite.config.js injects both into index.html and 404.html; scripts/icons.mjs reuses them for
// og.png. Every number comes from src/composition.js, so the poster, the canvas-2D hero and the
// three.js hero agree on where everything is.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VIEW_W, VIEW_H, SCREENS, BEZEL, LABELS, BADGE, FILM, SEEK_TO, filmState, hillBack, hillMiddle, hillFront, bezelRect, badgeBox,
} from '../src/composition.js';

const here = dirname(fileURLToPath(import.meta.url));
export const LOGO_FILE = resolve(here, '../branding/kino-logo.svg');

const n = (v) => {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? '0' : String(r);
};

/** The cookie + play path, exactly as branding/kino-logo.svg has it. */
export function logoPath() {
  const svg = readFileSync(LOGO_FILE, 'utf8');
  const m = svg.match(/<path[^>]*fill-rule="evenodd"[^>]*\sd="([^"]+)"/);
  if (!m) throw new Error('kino-logo.svg: the cookie path was not found');
  return m[1];
}

/** A polar outline r = R(1 + a cos(kθ)), θ clockwise from 12 o'clock, as a short path string. */
export function lobes(cx, cy, R, k, a, samples = 72) {
  let d = '';
  for (let i = 0; i < samples; i++) {
    const th = (i / samples) * Math.PI * 2;
    const r = R * (1 + a * Math.cos(k * th));
    d += (i ? 'L' : 'M') + n(cx + Math.sin(th) * r) + ' ' + n(cy - Math.cos(th) * r);
  }
  return d + 'Z';
}

/**
 * Shared definitions, once per page: the cookie path (#kc), the ring mask (#km), the themed logo
 * symbol (#kl: mark #CFBDFF, dot #FFB2B7, play and ring are true holes) and the Cookie9Sided tile.
 */
export function defsSvg() {
  return (
    '<svg class="defs" width="0" height="0" aria-hidden="true" focusable="false"><defs>' +
    `<path id="kc" fill-rule="evenodd" d="${logoPath()}"/>` +
    '<mask id="km" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256"><rect width="256" height="256" fill="#fff"/><circle cx="206" cy="50" r="30"/></mask>' +
    '<symbol id="kl" viewBox="0 0 256 256"><use href="#kc" mask="url(#km)" fill="#CFBDFF"/><circle cx="206" cy="50" r="22" fill="#FFB2B7"/></symbol>' +
    `<symbol id="tile" viewBox="0 0 48 48"><path d="${lobes(24, 24, 21.6, 9, 0.075)}" fill="#502EA2"/></symbol>` +
    '</defs></svg>'
  );
}

function filmSymbol(t) {
  const st = filmState(t, {});
  const W = 160, H = 90;
  const hill = (fn, s, color) => {
    let d = 'M0 ' + n(H + 1);
    for (let i = 0; i <= 24; i++) {
      const u = i / 24;
      d += 'L' + n(u * W) + ' ' + n(fn(u, s) * H);
    }
    return `<path d="${d}L${W} ${n(H + 1)}Z" fill="${color}"/>`;
  };
  return (
    '<linearGradient id="psky" x1="0" y1="0" x2="0" y2=".62">' +
    `<stop offset="0" stop-color="${FILM.skyTop}"/><stop offset="1" stop-color="${FILM.skyHorizon}"/></linearGradient>` +
    `<symbol id="pfilm" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">` +
    `<rect width="${W}" height="${H}" fill="url(#psky)"/>` +
    `<path d="${lobes(st.sunX * W, st.sunY * H, 9, 9, 0.075, 54)}" fill="${FILM.sun}"/>` +
    hill(hillBack, st.back, FILM.back) +
    hill(hillMiddle, st.middle, FILM.middle) +
    hill(hillFront, st.front, FILM.front) +
    '</symbol>'
  );
}

/**
 * The T0 poster: the badge and every screen showing the same frame, progress bars aligned at
 * 1:02:15. The tablet (index 2) carries class pd2 so CSS can hide it below 768. `labels` adds the
 * name labels (CSS shows them from 768).
 */
export function posterSvg({ inlineStyle = false, labels = true, id = 'poster' } = {}) {
  const st = filmState(SEEK_TO, {});
  let defs = filmSymbol(SEEK_TO);
  let body = '';
  SCREENS.forEach((s, i) => {
    const b = BEZEL[s.kind];
    const r = bezelRect(i);
    defs += `<clipPath id="pc${i}"><rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="${b.sr}"/></clipPath>`;
    let g = '';
    if (s.kind === 'tv') {
      const mx = r.x + r.w / 2;
      g += `<path d="M${n(mx - 3)} ${r.y + r.h}h6v7h-6zM${n(mx - 22)} ${r.y + r.h + 7}h44v3h-44z" fill="#2B292F"/>`;
    } else if (s.kind === 'laptop') {
      g += `<path d="M${r.x - 8} ${r.y + r.h + 7}H${r.x + r.w + 8}L${r.x + r.w} ${r.y + r.h}H${r.x}Z" fill="#2B292F"/>`;
    }
    g += `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="${r.r}" fill="#1C1B20" stroke="#48454E" stroke-width="1.5"/>`;
    // The bar: track, fill to 1:02:15 of 2:10:00, a white playhead.
    const inset = Math.max(2, s.w * 0.05), bw = s.w - inset * 2, bh = Math.max(1.5, s.h * 0.035);
    const by = s.y + s.h * 0.955 - bh / 2;
    const px = s.x + inset + bw * st.progress;
    g +=
      `<g clip-path="url(#pc${i})"><use href="#pfilm" x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}"/>` +
      `<rect x="${n(s.x + inset)}" y="${n(by)}" width="${n(bw)}" height="${n(bh)}" fill="#E6E1E9" fill-opacity=".16"/>` +
      `<rect x="${n(s.x + inset)}" y="${n(by)}" width="${n(bw * st.progress)}" height="${n(bh)}" fill="#CFBDFF"/>` +
      `<rect x="${n(px - 0.75)}" y="${n(by - bh * 0.7)}" width="1.5" height="${n(bh * 2.4)}" fill="#fff"/></g>`;
    if (labels) {
      const ly = r.y + r.h + (s.kind === 'tv' ? 14 : s.kind === 'laptop' ? 12 : 6) + 9;
      g += `<text class="plab" x="${n(r.x + r.w / 2)}" y="${n(ly)}" text-anchor="middle"${inlineStyle ? ' font-size="11" font-weight="600" fill="#CAC4CF" font-family="Lexend"' : ''}>${LABELS[i]}</text>`;
    }
    body += `<g class="pd pd${i}">${g}</g>`;
  });
  const bb = badgeBox();
  body += `<use href="#kl" x="${n(bb.x)}" y="${n(bb.y)}" width="${BADGE.size}" height="${BADGE.size}"/>`;
  return (
    `<svg class="poster" id="${id}" viewBox="0 0 ${VIEW_W} ${VIEW_H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">` +
    `<defs>${defs}</defs>${body}</svg>`
  );
}
