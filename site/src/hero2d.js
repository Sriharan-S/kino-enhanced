// T1: the hero story in canvas 2D at 30 fps (brief 3.6, "T1 canvas-2D view"). It reads the shared
// timeline through host.step() and draws the poster's composition, so the badge never moves when a
// tier changes. Same view interface as hero3d.js.
//
// Cost: everything that does not move (ground, bezels, stands, labels) is painted once per resize
// into a layer; a frame is that layer, four flat films, the badge and whatever cues are in the air.

import {
  SCREENS, BEZEL, LABELS, SOURCES, VIEW_W, badgeBox, dotPoint, bezelRect, screenPort, SEEK_TO, timecode, RUNTIME,
} from './composition.js';
import { BADGE, PAUSE, SEEK } from './timeline.js';
import { animate } from './scheduler.js';
import {
  C, font, fitCanvas, badgeSprite, glowSprite, roundRect, drawFilm, drawPaused, drawGlyph, drawSource, curvePoint, onFont,
} from './canvas.js';
import { outCubic } from './ease.js';

const SEEK_LABEL = timecode(SEEK_TO);

export function createHero2D(host) {
  const canvas = document.createElement('canvas');
  canvas.className = 'stage-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.stage.appendChild(canvas);
  const ctx = canvas.getContext('2d', { alpha: false });

  // Composition units -> canvas pixels.
  let k = 1, ox = 0, oy = 0, scale = 1;
  let badge = null, glow = null, layer = null;
  let fLabel = '', fSeek = '';
  let frame = null;
  let resolveReady;
  const ready = new Promise((r) => (resolveReady = r));
  const pt = { x: 0, y: 0 };
  const box = { x: 0, y: 0, w: 0, h: 0 };
  // Each device's region of the layer (canvas px): bezel, stand or base, and label.
  const regions = SCREENS.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  let devices = host.devices;

  const X = (u) => ox + u * k;
  const Y = (v) => oy + v * k;

  function place() {
    // Where the poster draws its 480 x 360 composition, relative to the stage.
    const p = host.poster();
    const sw = host.stage.clientWidth, sh = host.stage.clientHeight;
    if (host.mode() === 'backdrop') {
      const padX = p.w * 0.25, padY = p.h * 0.25;
      box.x = Math.max(0, p.x - padX);
      box.y = Math.max(0, p.y - padY);
      box.w = Math.min(sw, p.x + p.w + padX) - box.x;
      box.h = Math.min(sh, p.y + p.h + padY) - box.y;
    } else {
      box.x = 0; box.y = 0; box.w = sw; box.h = sh;
    }
    const s = canvas.style;
    s.left = box.x + 'px';
    s.top = box.y + 'px';
    s.width = box.w + 'px';
    s.height = box.h + 'px';
  }

  function bezel(g, i) {
    const s = SCREENS[i];
    const r = bezelRect(i);
    g.fillStyle = C.high;
    if (s.kind === 'tv') {
      const mx = X(r.x + r.w / 2);
      g.fillRect(mx - 3 * k, Y(r.y + r.h), 6 * k, 7 * k);
      roundRect(g, mx - 22 * k, Y(r.y + r.h + 7), 44 * k, 3 * k, 1.5 * k);
      g.fill();
    } else if (s.kind === 'laptop') {
      g.beginPath();
      g.moveTo(X(r.x - 8), Y(r.y + r.h + 7));
      g.lineTo(X(r.x + r.w + 8), Y(r.y + r.h + 7));
      g.lineTo(X(r.x + r.w), Y(r.y + r.h));
      g.lineTo(X(r.x), Y(r.y + r.h));
      g.closePath();
      g.fill();
    }
    roundRect(g, X(r.x), Y(r.y), r.w * k, r.h * k, r.r * k);
    g.fillStyle = C.low;
    g.fill();
    g.lineWidth = Math.max(1, 1.5 * k);
    g.strokeStyle = C.rule;
    g.stroke();
  }

  function labelY(i) {
    const s = SCREENS[i];
    const r = bezelRect(i);
    return r.y + r.h + (s.kind === 'tv' ? 14 : s.kind === 'laptop' ? 12 : 6);
  }

  function label(g, i) {
    const r = bezelRect(i);
    g.font = fLabel;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.fillStyle = C.dim;
    g.fillText(LABELS[i], X(r.x + r.w / 2), Y(labelY(i)));
  }

  function buildLayer() {
    if (!layer) layer = document.createElement('canvas');
    layer.width = canvas.width;
    layer.height = canvas.height;
    const g = layer.getContext('2d');
    g.fillStyle = C.ground;
    g.fillRect(0, 0, layer.width, layer.height);
    for (let i = 0; i < 4; i++) {
      if (devices !== 4 && i === 2) continue;
      bezel(g, i);
      if (devices === 4) label(g, i);
      const r = bezelRect(i);
      const R = regions[i];
      R.x = Math.max(0, Math.floor(X(r.x - 10)));
      R.y = Math.max(0, Math.floor(Y(r.y - 2)));
      R.w = Math.ceil(X(r.x + r.w + 10)) - R.x;
      R.h = Math.ceil(Y(labelY(i) + 16)) - R.y;
    }
  }

  function onSize(w, h, cw) {
    scale = w / cw;
    const p = host.poster();
    k = (p.w / VIEW_W) * scale;
    ox = (p.x - box.x) * scale;
    oy = (p.y - box.y) * scale;
    badge = badgeSprite(badgeBox().w * k, C.accent);
    glow = glowSprite(dotPoint().r * k * 5, C.coral);
    fLabel = font(11 * k);
    fSeek = font(9 * k);
    buildLayer();
    if (frame) draw(frame);
  }

  place();
  const unfit = fitCanvas(canvas, onSize);
  onFont(() => {
    fLabel = font(11 * k);
    if (layer) buildLayer();
    if (frame) draw(frame);
  });

  function screen(f, i) {
    const s = SCREENS[i];
    const b = BEZEL[s.kind];
    const sx = X(s.x), sy = Y(s.y), sw = s.w * k, sh = s.h * k;
    ctx.save();
    roundRect(ctx, sx, sy, sw, sh, b.sr * k);
    ctx.clip();
    drawFilm(ctx, sx, sy, sw, sh, f.media[i], false);
    if (f.flash[i] >= 0) {
      const a = ctx.globalAlpha;
      ctx.globalAlpha = a * (1 - f.flash[i]);
      drawFilm(ctx, sx, sy, sw, sh, f.flashFrom[i], false);
      ctx.globalAlpha = a;
    }
    if (f.paused[i]) drawPaused(ctx, sx, sy, sw, sh);
    // The transport bar: aligned on every screen once they are in step.
    const prog = Math.min(1, Math.max(0, f.media[i] / RUNTIME));
    const bh = Math.max(1.5, sh * 0.035), inset = Math.max(2, sw * 0.05), bw = sw - inset * 2;
    const by = sy + sh * 0.955 - bh / 2;
    ctx.fillStyle = 'rgba(230,225,233,0.16)';
    ctx.fillRect(sx + inset, by, bw, bh);
    ctx.fillStyle = C.accent;
    ctx.fillRect(sx + inset, by, bw * prog, bh);
    ctx.fillStyle = '#fff';
    ctx.fillRect(sx + inset + bw * prog - 1.5 * scale, by - bh * 0.7, 3 * scale, bh * 2.4);
    // Glyph pop: scale 0.6 -> 1, then a fade, over 700 ms.
    if (f.glyph[i] >= 0) {
      const g = f.glyphT[i];
      const gs = 0.6 + 0.4 * outCubic(Math.min(1, g / 0.3));
      const base = ctx.globalAlpha;
      const gr = Math.min(sw, sh) * 0.2 * gs;
      ctx.globalAlpha = base * (g < 0.4 ? 1 : 1 - (g - 0.4) / 0.6) * 0.6;
      ctx.beginPath();
      ctx.arc(sx + sw / 2, sy + sh * 0.46, gr * 1.35, 0, Math.PI * 2);
      ctx.fillStyle = C.ground;
      ctx.fill();
      ctx.globalAlpha /= 0.6;
      drawGlyph(ctx, f.glyph[i], sx + sw / 2 + (f.glyph[i] === 0 ? gr * 0.12 : 0), sy + sh * 0.46, gr * 0.62, '#fff');
      ctx.globalAlpha = base;
    }
    ctx.restore();
    // The copy this screen plays (a file or a link), as a corner badge.
    drawSource(ctx, SOURCES[i], sx + 9 * k, sy + sh - 11 * k, 10 * k, C.surface, C.ink);
  }

  function ripples(f, i) {
    const s = SCREENS[i];
    const cx = X(s.x + s.w / 2), cy = Y(s.y + s.h / 2);
    const rad = Math.max(s.w, s.h) * 0.5 * k;
    if (f.press[i] >= 0) {
      const p = f.press[i];
      ctx.globalAlpha = 0.22 * (1 - p);
      ctx.beginPath();
      ctx.arc(cx, cy, rad * (0.2 + 0.5 * p), 0, Math.PI * 2);
      ctx.fillStyle = C.ink;
      ctx.fill();
    }
    if (f.ripple[i] >= 0) {
      // Arrival ripple: scale 0.2 -> 1.6, alpha 0.6 -> 0, 600 ms ease-out.
      ctx.globalAlpha = 0.6 * (1 - f.ripple[i]);
      ctx.beginPath();
      ctx.arc(cx, cy, rad * (0.2 + 1.4 * outCubic(f.ripple[i])), 0, Math.PI * 2);
      ctx.lineWidth = 2 * k;
      ctx.strokeStyle = C.cue;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function cue(f, j) {
    const from = f.flightFrom[j], to = f.flightTo[j];
    const d = dotPoint();
    let x0, y0, x1, y1;
    if (from === BADGE) {
      const p = screenPort(to);
      x0 = d.x; y0 = d.y; x1 = p.x; y1 = p.y;
    } else {
      const p = screenPort(from);
      x0 = p.x; y0 = p.y; x1 = d.x; y1 = d.y;
    }
    const pe = f.flightP[j];
    // An 8-step alpha trail behind the head, fading towards coral.
    for (let s = 8; s >= 1; s--) {
      const q = pe - s * 0.028;
      if (q <= 0) continue;
      curvePoint(x0, y0, x1, y1, 0.22, q, pt);
      ctx.globalAlpha = 0.5 * (1 - s / 9);
      ctx.beginPath();
      ctx.arc(X(pt.x), Y(pt.y), (5.5 - s * 0.45) * k, 0, Math.PI * 2);
      ctx.fillStyle = s > 4 ? C.coral : C.cue;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    curvePoint(x0, y0, x1, y1, 0.22, pe, pt);
    const hx = X(pt.x), hy = Y(pt.y);
    if (f.flightGlyph[j] === SEEK) {
      ctx.font = fSeek;
      const tw = ctx.measureText(SEEK_LABEL).width;
      const w = tw + 12 * k, h = 15 * k;
      roundRect(ctx, hx - w / 2, hy - h / 2, w, h, h / 2);
      ctx.fillStyle = C.cue;
      ctx.fill();
      ctx.fillStyle = C.onCue;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(SEEK_LABEL, hx, hy + 0.5 * k);
    } else {
      ctx.beginPath();
      ctx.arc(hx, hy, 7 * k, 0, Math.PI * 2);
      ctx.fillStyle = C.cue;
      ctx.fill();
      drawGlyph(ctx, f.flightGlyph[j], hx + (f.flightGlyph[j] === PAUSE ? 0 : 0.6 * k), hy, 3.6 * k, C.onCue);
    }
  }

  function draw(f) {
    frame = f;
    if (!badge || !layer) return;
    ctx.globalAlpha = 1;
    let entering = false;
    for (let i = 0; i < 4; i++) if (f.active[i] && f.enter[i] < 1) entering = true;
    if (!entering) {
      ctx.drawImage(layer, 0, 0);
      for (let i = 0; i < 4; i++) if (f.active[i]) screen(f, i);
    } else {
      // Devices land: scale 0.85 -> 1, opacity 0 -> 1, rising into place.
      ctx.fillStyle = C.ground;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < 4; i++) {
        const e = f.enter[i];
        if (!f.active[i] || e <= 0) continue;
        const R = regions[i];
        const r = bezelRect(i);
        const cx = X(r.x + r.w / 2), cy = Y(r.y + r.h / 2);
        const sc = 0.85 + 0.15 * e;
        ctx.save();
        ctx.globalAlpha = e;
        ctx.translate(cx, cy + (1 - e) * 14 * k);
        ctx.scale(sc, sc);
        ctx.translate(-cx, -cy);
        ctx.drawImage(layer, R.x, R.y, R.w, R.h, R.x, R.y, R.w, R.h);
        screen(f, i);
        ctx.restore();
      }
    }
    for (let i = 0; i < 4; i++) if (f.active[i]) ripples(f, i);
    // Below 768 only the presser's name shows, for 1.2 s.
    if (devices !== 4) {
      for (let i = 0; i < 4; i++) {
        const p = f.label[i];
        if (p < 0 || !f.active[i]) continue;
        ctx.globalAlpha = p < 0.15 ? p / 0.15 : p > 0.8 ? (1 - p) / 0.2 : 1;
        label(ctx, i);
      }
      ctx.globalAlpha = 1;
    }

    // The room: glow (light only), the badge sprite, then the live dot.
    const bb = badgeBox();
    const d = dotPoint();
    const dx = X(d.x), dy = Y(d.y);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.55 * f.glow;
    ctx.drawImage(glow, dx - glow.width / 2, dy - glow.height / 2);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(badge, X(bb.x), Y(bb.y), bb.w * k, bb.h * k);
    ctx.beginPath();
    ctx.arc(dx, dy, d.r * k * f.dotScale, 0, Math.PI * 2);
    ctx.fillStyle = C.cue;
    ctx.fill();
    if (f.ring >= 0) {
      ctx.globalAlpha = f.ringAlpha;
      ctx.beginPath();
      ctx.arc(dx, dy, Math.max(0.1, f.ringRadius * 60 * k), 0, Math.PI * 2);
      ctx.lineWidth = 2.5 * k;
      ctx.strokeStyle = C.cue;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (let j = 0; j < f.flights; j++) cue(f, j);
  }

  const anim = animate((now) => {
    draw(host.step(now));
    resolveReady();
    return 30;
  }, 0);

  return {
    canvas,
    ready,
    start() {
      anim.setVisible(true);
      anim.wake(30);
    },
    stop() {
      anim.sleep();
    },
    setRest() {},
    setPointer() {},
    hitTest(clientX, clientY) {
      const rc = canvas.getBoundingClientRect();
      const u = ((clientX - rc.left) * scale - ox) / k;
      const v = ((clientY - rc.top) * scale - oy) / k;
      for (let i = 3; i >= 0; i--) {
        if (devices !== 4 && i === 2) continue;
        const r = bezelRect(i);
        if (u >= r.x - 6 && u <= r.x + r.w + 6 && v >= r.y - 6 && v <= r.y + r.h + 10) return i;
      }
      return -1;
    },
    layout(info) {
      const changed = info.devices !== devices;
      devices = info.devices;
      place();
      // The ResizeObserver catches size changes; a move or a device change needs the mapping again.
      const rc = canvas.getBoundingClientRect();
      if (rc.width && canvas.width) onSize(canvas.width, canvas.height, rc.width);
      else if (changed && layer) buildLayer();
    },
    renderOnce() {
      draw(host.step(performance.now()));
    },
    dispose() {
      anim.sleep();
      anim.remove();
      unfit();
      canvas.remove();
      layer = null;
    },
  };
}
