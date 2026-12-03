// Shared canvas-2D helpers: sizing, the logo, the made-up film and a few glyphs.
// Rules from the brief (3.7, 3.9): DPR capped at 2 and at most 1.5M pixels per canvas; sizes come
// from a ResizeObserver (device-pixel-content-box where available), applied once per frame; no
// shadowBlur anywhere, glows are pre-rendered sprites.

import { FILM, filmState, hillBack, hillMiddle, hillFront } from './composition.js';

export const C = {
  ground: '#141218',
  low: '#1C1B20',
  surface: '#211F24',
  high: '#2B292F',
  top: '#36343A',
  ink: '#E6E1E9',
  dim: '#CAC4CF',
  outline: '#948F99',
  rule: '#48454E',
  accent: '#CFBDFF',
  onAccent: '#390B8C',
  accentBox: '#502EA2',
  onAccentBox: '#E8DDFF',
  cue: '#FFB2B7',
  onCue: '#610F1E',
  ready: '#6ECB5A',
  coral: '#FF8A65',
};

export const FONT = 'Lexend, "Lexend Fallback", system-ui, sans-serif';
export const font = (px, weight = 600) => weight + ' ' + Math.max(1, Math.round(px * 10) / 10) + 'px ' + FONT;

const MAX_DPR = 2;
const MAX_PIXELS = 1.5e6;

/**
 * Keeps a canvas's backing store matched to its CSS box. onSize(w, h, cssW, cssH, scale) runs after
 * each change, at most once per frame. Returns a disconnect function.
 */
export function fitCanvas(canvas, onSize) {
  let cw = 0, ch = 0, dw = 0, dh = 0, pending = 0;
  const apply = () => {
    pending = 0;
    if (cw < 1 || ch < 1) return;
    let w = dw || Math.round(cw * (window.devicePixelRatio || 1));
    let h = dh || Math.round(ch * (window.devicePixelRatio || 1));
    if (w / cw > MAX_DPR) {
      w = Math.round(cw * MAX_DPR);
      h = Math.round(ch * MAX_DPR);
    }
    if (w * h > MAX_PIXELS) {
      const k = Math.sqrt(MAX_PIXELS / (w * h));
      w = Math.floor(w * k);
      h = Math.floor(h * k);
    }
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    onSize(w, h, cw, ch, w / cw);
  };
  const ro = new ResizeObserver((entries) => {
    const e = entries[entries.length - 1];
    cw = e.contentRect.width;
    ch = e.contentRect.height;
    const d = e.devicePixelContentBoxSize && e.devicePixelContentBoxSize[0];
    dw = d ? d.inlineSize : 0;
    dh = d ? d.blockSize : 0;
    if (!pending) pending = requestAnimationFrame(apply);
  });
  try {
    ro.observe(canvas, { box: 'device-pixel-content-box' });
  } catch {
    ro.observe(canvas);
  }
  return () => {
    ro.disconnect();
    if (pending) cancelAnimationFrame(pending);
  };
}

/** Runs fn once the page font has loaded (and again never). Static frames redraw then. */
export function onFont(fn) {
  if (!document.fonts) return;
  document.fonts.load('600 16px Lexend').then(fn, () => {});
}

// ---------------------------------------------------------------------------------------------
// The logo: the exact path from docs/branding/kino-logo.svg (the cookie and the play hole, even-odd),
// read from the inline <path id="kc"> so it is not shipped twice.

let cookie = null;
export function cookiePath() {
  if (cookie) return cookie;
  const el = document.getElementById('kc');
  const d = el && el.getAttribute('d');
  try {
    cookie = new Path2D(d || '');
  } catch {
    cookie = new Path2D();
    cookie.arc(128, 128, 110, 0, Math.PI * 2);
  }
  return cookie;
}

/**
 * Paints the badge (the room) into a sprite of `px` pixels: the cookie with the play hole and the
 * ring around the dot cut out with destination-out, never overpainted. The dot itself is not in
 * the sprite; callers draw it so it can Beat.
 */
export function badgeSprite(px, color = C.accent) {
  const s = Math.max(2, Math.ceil(px));
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const g = c.getContext('2d');
  g.scale(s / 256, s / 256);
  g.fillStyle = color;
  g.fill(cookiePath(), 'evenodd');
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.arc(206, 50, 30, 0, Math.PI * 2);
  g.fill();
  return c;
}

/** A soft radial glow sprite, painted once. */
export function glowSprite(px, color) {
  const s = Math.max(4, Math.ceil(px));
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const g = c.getContext('2d');
  const r = s / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, color);
  grad.addColorStop(0.35, hexA(color, 0.45));
  grad.addColorStop(1, hexA(color, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  return c;
}

export function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
}

/** A nine-lobed cookie outline (r = R(1 + a cos 9θ)) as a reusable unit Path2D. */
const cookies = new Map();
export function lobePath(lobes = 9, amp = 0.075, samples = 108) {
  const key = lobes + ':' + amp;
  let p = cookies.get(key);
  if (p) return p;
  p = new Path2D();
  for (let i = 0; i <= samples; i++) {
    const th = (i / samples) * Math.PI * 2;
    const r = 1 + amp * Math.cos(lobes * th);
    const x = Math.sin(th) * r;
    const y = -Math.cos(th) * r;
    if (i === 0) p.moveTo(x, y);
    else p.lineTo(x, y);
  }
  p.closePath();
  cookies.set(key, p);
  return p;
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
    return;
  }
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// ---------------------------------------------------------------------------------------------
// The made-up film ("sunset drive"), flat. A pure function of media time: two screens at the same
// time draw the same frame.

const filmCache = new WeakMap();
const fs = {};
const PIC = 16 / 9;

function filmPaints(ctx) {
  let p = filmCache.get(ctx);
  if (p) return p;
  const sky = ctx.createLinearGradient(0, 0, 0, 0.62);
  sky.addColorStop(0, FILM.skyTop);
  sky.addColorStop(1, FILM.skyHorizon);
  p = { sky };
  filmCache.set(ctx, p);
  return p;
}

function hill(ctx, fn, s, u0, u1, color) {
  const n = 18;
  ctx.beginPath();
  ctx.moveTo(u0 * PIC, 1.01);
  for (let i = 0; i <= n; i++) {
    const u = u0 + ((u1 - u0) * i) / n;
    ctx.lineTo(u * PIC, fn(u, s));
  }
  ctx.lineTo(u1 * PIC, 1.01);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/**
 * Draws the film picture at media time `t` into the screen rect (CSS-free canvas units), cropped
 * like object-fit: cover. `bar` draws the transport bar in the bottom 7%. Leaves ctx state as found.
 */
export function drawFilm(ctx, x, y, w, h, t, bar = true) {
  const st = filmState(t, fs);
  const paints = filmPaints(ctx);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  // Picture space: 16:9 units (width PIC, height 1), scaled to cover the screen.
  const s = Math.max(w / PIC, h);
  const ox = x + (w - PIC * s) / 2;
  const oy = y + (h - s) / 2;
  // The visible part of the picture, so hills are only sampled where they show.
  const u0 = Math.max(0, (x - ox) / (PIC * s));
  const u1 = Math.min(1, (x + w - ox) / (PIC * s));
  ctx.translate(ox, oy);
  ctx.scale(s, s);
  ctx.fillStyle = paints.sky;
  ctx.fillRect(0, 0, PIC, 1);
  // The sun: a small nine-lobed cookie that sets over 90 s of media time.
  ctx.save();
  ctx.translate(st.sunX * PIC, st.sunY);
  ctx.scale(0.1, 0.1);
  ctx.fillStyle = FILM.sun;
  ctx.fill(lobePath(9, 0.075));
  ctx.restore();
  hill(ctx, hillBack, st.back, u0, u1, FILM.back);
  hill(ctx, hillMiddle, st.middle, u0, u1, FILM.middle);
  hill(ctx, hillFront, st.front, u0, u1, FILM.front);
  ctx.restore();
  if (bar) drawBar(ctx, x, y, w, h, st.progress);
}

export function drawBar(ctx, x, y, w, h, progress) {
  const bh = Math.max(1.5, h * 0.035);
  const by = y + h * 0.965 - bh / 2;
  const inset = Math.max(2, w * 0.05);
  const bw = w - inset * 2;
  ctx.fillStyle = FILM.track;
  ctx.fillRect(x + inset, by, bw, bh);
  ctx.fillStyle = FILM.fill;
  ctx.fillRect(x + inset, by, bw * progress, bh);
  ctx.fillStyle = '#fff';
  const ph = Math.max(3, bh * 2.4);
  ctx.fillRect(x + inset + bw * progress - 1.5, by + bh / 2 - ph / 2, 3, ph);
}

/** The paused look: 30% less saturation, 20% darker, two rounded pause bars. */
export function drawPaused(ctx, x, y, w, h) {
  ctx.save();
  ctx.globalCompositeOperation = 'saturation';
  ctx.fillStyle = 'rgba(128,128,128,0.3)';
  ctx.fillRect(x, y, w, h);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.fillRect(x, y, w, h);
  const m = Math.min(w, h);
  const bw = m * 0.07, bh = m * 0.26;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  const cx = x + w / 2, cy = y + h * 0.46;
  roundRect(ctx, cx - bw * 1.6, cy - bh / 2, bw, bh, bw / 2);
  ctx.fill();
  roundRect(ctx, cx + bw * 0.6, cy - bh / 2, bw, bh, bw / 2);
  ctx.fill();
  ctx.restore();
}

/** A play, pause or seek glyph centred at (cx, cy), `r` its half size. kind: 0 play, 1 pause, 2 seek. */
export function drawGlyph(ctx, kind, cx, cy, r, color) {
  ctx.fillStyle = color;
  if (kind === 0) {
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.55, cy - r * 0.8);
    ctx.lineTo(cx + r * 0.85, cy);
    ctx.lineTo(cx - r * 0.55, cy + r * 0.8);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 1) {
    const bw = r * 0.5;
    roundRect(ctx, cx - r * 0.75, cy - r * 0.8, bw, r * 1.6, bw / 3);
    ctx.fill();
    roundRect(ctx, cx + r * 0.25, cy - r * 0.8, bw, r * 1.6, bw / 3);
    ctx.fill();
  } else {
    for (let i = 0; i < 2; i++) {
      const o = i * r * 0.85 - r * 0.85;
      ctx.beginPath();
      ctx.moveTo(cx + o, cy - r * 0.7);
      ctx.lineTo(cx + o + r * 0.85, cy);
      ctx.lineTo(cx + o, cy + r * 0.7);
      ctx.closePath();
      ctx.fill();
    }
  }
}

/** A file token (a page with a folded corner) or a link token (two chain links). */
export function drawSource(ctx, kind, cx, cy, size, fill, ink) {
  const w = size * 0.78, h = size;
  if (kind === 0) {
    const x = cx - w / 2, y = cy - h / 2, f = w * 0.32;
    ctx.beginPath();
    ctx.moveTo(x + 2, y);
    ctx.lineTo(x + w - f, y);
    ctx.lineTo(x + w, y + f);
    ctx.lineTo(x + w, y + h - 2);
    ctx.quadraticCurveTo(x + w, y + h, x + w - 2, y + h);
    ctx.lineTo(x + 2, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - 2);
    ctx.lineTo(x, y + 2);
    ctx.quadraticCurveTo(x, y, x + 2, y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.globalAlpha *= 0.5;
    ctx.beginPath();
    ctx.moveTo(x + w - f, y);
    ctx.lineTo(x + w - f, y + f);
    ctx.lineTo(x + w, y + f);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha /= 0.5;
  } else {
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(1, size * 0.09);
    ctx.lineCap = 'round';
    const l = size * 0.17;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-Math.PI / 4);
    roundRect(ctx, -l * 2.1, -l * 0.75, l * 2.4, l * 1.5, l * 0.75);
    ctx.stroke();
    roundRect(ctx, -l * 0.3, -l * 0.75, l * 2.4, l * 1.5, l * 0.75);
    ctx.stroke();
    ctx.restore();
  }
}

/** A point on a quadratic curve from (x0, y0) to (x1, y1) lifted by `lift` (fraction of length). */
export function curvePoint(x0, y0, x1, y1, lift, p, out) {
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  // Lift towards "up" on screen: the normal that points upwards.
  let nx = -dy / len, ny = dx / len;
  if (ny > 0) { nx = -nx; ny = -ny; }
  const qx = mx + nx * len * lift, qy = my + ny * len * lift;
  const a = (1 - p) * (1 - p), b = 2 * (1 - p) * p, c = p * p;
  out.x = a * x0 + b * qx + c * x1;
  out.y = a * y0 + b * qy + c * y1;
  return out;
}
