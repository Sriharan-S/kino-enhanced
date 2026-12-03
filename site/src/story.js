// S5 "How Kino works": one sticky canvas-2D story in four chapters (brief 3.5 S5, 3.7).
// The chapter whose block crosses the middle band of the viewport is active; chapters are
// time-driven once active (never scrubbed by scroll). Runs only while #how intersects: 30 fps for
// the chapter loops, 60 fps during the 400 ms layout transitions. Reduced motion: each chapter is
// its end-state still, swapped instantly.

import { animate } from './scheduler.js';
import {
  C, font, fitCanvas, badgeSprite, roundRect, drawFilm, drawPaused, drawGlyph, drawSource, lobePath, curvePoint, onFont,
} from './canvas.js';
import { ease, decel, outCubic, spring, span, lerp } from './ease.js';
import { timecode, SEEK_TO } from './composition.js';

const W = 400, H = 300;
const PLAY = 0, PAUSE = 1, SEEK = 2;

// Players: Maya's Windows PC, Leo's browser, Ana's browser (unit space 400 x 300).
const DEV = [
  { x: 20, y: 115, w: 104, h: 58, kind: 'tv', src: 0 },
  { x: 146, y: 116, w: 116, h: 72, kind: 'browser', src: 1 },
  { x: 286, y: 122, w: 108, h: 60, kind: 'browser', src: 0 },
];
const LEO = 1;
const LETTERS = ['M', 'L', 'A'];
const SEEK_LABEL = timecode(SEEK_TO);
const noDash = [];

// Per-chapter layouts. Each value is interpolated over 400 ms when the chapter changes.
const LAYOUTS = [
  { nx: 200, ny: 48, nr: 26, na: 0.4, dev: 1, dy: 0, links: 0, tracks: 0, av: 0 },
  { nx: 200, ny: 44, nr: 28, na: 1, dev: 1, dy: 0, links: 1, tracks: 0, av: 0 },
  { nx: 200, ny: 50, nr: 24, na: 1, dev: 0, dy: 22, links: 0, tracks: 1, av: 0 },
  { nx: 200, ny: 44, nr: 26, na: 1, dev: 1, dy: -10, links: 0.35, tracks: 0, av: 1 },
];
const KEYS = Object.keys(LAYOUTS[0]);

const TRACK = { x0: 78, x1: 360, room: 150, you: 206 };

export function initStory() {
  const section = document.getElementById('how');
  if (!section) return;
  const stage = section.querySelector('.story-stage');
  const canvas = section.querySelector('.story-canvas');
  const blocks = [...section.querySelectorAll('.chapter')];
  const labels = [...section.querySelectorAll('.story-label')];
  const pill = section.querySelector('.story-pill');
  const bubble = section.querySelector('.story-bubble');
  const buttons = section.querySelectorAll('[data-cue]');
  if (!canvas || !blocks.length) return;
  const ctx = canvas.getContext('2d', { alpha: false });
  const mqReduce = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => mqReduce.matches;

  // ---- state --------------------------------------------------------------------------------
  let chapter = 0;
  let chapterAt = 0; // story time the chapter started
  let from = { ...LAYOUTS[0] }, cur = { ...LAYOUTS[0] }, transAt = -1;
  let time = 0, last = -1;
  // Films: one media clock for all three, so they are always on the same frame.
  let mediaBase = 2467, mediaAt = 0, paused = false;
  const media = () => (paused ? mediaBase : mediaBase + (time - mediaAt));
  const setPaused = (p) => {
    mediaBase = media();
    mediaAt = time;
    paused = p;
  };
  const seek = (m) => {
    mediaBase = m;
    mediaAt = time;
  };
  // Chapter 2 cue sequences.
  let seqAt = -1, seqKind = PLAY, seqApplied = true, nextCycle = 0, auto = true, queued = -1, cycleIdx = 0;
  let linksAt = 0;
  let readyAt = 0, ch4Played = false;
  let pillState = '';

  // ---- geometry -----------------------------------------------------------------------------
  let k = 1, ox = 0, oy = 0, pxScale = 1, sprite = null, fSmall = '', fTag = '', fAv = '';
  const X = (u) => ox + u * k;
  const Y = (v) => oy + v * k;
  const pt = { x: 0, y: 0 };
  const dash = [4, 4];

  function onSize(w, h, cw) {
    pxScale = w / cw;
    k = Math.min(w / W, h / H);
    ox = (w - W * k) / 2;
    oy = (h - H * k) / 2;
    sprite = badgeSprite(60 * k * 2, C.accent);
    fSmall = font(9.5 * k);
    fTag = font(9 * k);
    fAv = font(13 * k);
    placeOverlays(cw);
    draw();
  }
  fitCanvas(canvas, onSize);
  onFont(() => {
    fontGen++;
    fSmall = font(9.5 * k);
    fTag = font(9 * k);
    fAv = font(13 * k);
    draw();
  });

  function placeOverlays(cw) {
    const s = 1 / pxScale; // canvas px -> CSS px
    labels.forEach((el, i) => {
      const d = DEV[i];
      el.style.maxWidth = Math.max(80, cw / 3 - 8) + 'px';
      // Centred under the device, but never past the stage's edges.
      const half = el.offsetWidth / 2;
      const x = Math.min(cw - 6 - half, Math.max(6 + half, X(d.x + d.w / 2) * s));
      el.style.left = x + 'px';
      el.style.top = Y(d.y + d.h + (d.kind === 'tv' ? 18 : 10)) * s + 'px';
    });
    pill.style.left = X(200) * s + 'px';
    pill.style.top = Y(96) * s + 'px';
    bubble.style.left = X(DEV[LEO].x + DEV[LEO].w - 18) * s + 'px';
    bubble.style.top = Y(DEV[LEO].y - 12) * s + 'px';
  }

  // ---- chapters -----------------------------------------------------------------------------
  function activate(n) {
    if (n === chapter && chapterAt >= 0 && started) return;
    started = true;
    const prev = chapter;
    chapter = n;
    chapterAt = time;
    blocks.forEach((b, i) => b.classList.toggle('is-active', i === n));
    stage.dataset.chapter = String(n + 1);
    from = { ...cur };
    transAt = reduced() ? -1 : time;
    if (reduced()) Object.assign(cur, LAYOUTS[n]);
    if (n === 0 && paused) setPaused(false);
    if (n === 1) {
      linksAt = time;
      // Enter the play -> pause -> seek cycle at the point that makes sense for the films now.
      cycleIdx = paused ? 0 : 1;
      nextCycle = time + 0.5;
      seqAt = -1;
    }
    if (n === 3) {
      readyAt = time;
      ch4Played = false;
      if (!reduced()) setPaused(true);
      else if (paused) setPaused(false);
    }
    setPill('');
    if (n !== 3) bubble.classList.remove('on');
    if (reduced()) endState(n);
    wake(prev !== n ? 60 : 30);
  }
  let started = false;

  function endState(n) {
    if (n === 3) {
      if (paused) setPaused(false);
      bubble.classList.add('on');
    }
    draw();
  }

  function setPill(s) {
    if (s === pillState) return;
    pillState = s;
    if (s) {
      pill.textContent = s;
      pill.classList.add('on');
    } else pill.classList.remove('on');
  }

  // Chapter 2: a cue from Leo, through the theatre, to everyone.
  function startSeq(kind) {
    seqAt = time;
    seqKind = kind;
    seqApplied = false;
  }
  function applySeq() {
    if (seqKind === PLAY) setPaused(false);
    else if (seqKind === PAUSE) setPaused(true);
    else seek(SEEK_TO);
    seqApplied = true;
  }
  buttons.forEach((b) =>
    b.addEventListener('click', () => {
      auto = false;
      const kind = b.dataset.cue === 'play' ? PLAY : b.dataset.cue === 'pause' ? PAUSE : SEEK;
      if (reduced()) {
        seqKind = kind;
        applySeq();
        seqAt = -1;
        draw();
        return;
      }
      if (chapter !== 1) activate(1);
      if (seqAt >= 0 && !seqApplied) queued = kind;
      else startSeq(kind);
      wake(30);
    }),
  );

  // ---- the loop -----------------------------------------------------------------------------
  let visible = false;
  const anim = animate((now) => {
    if (last >= 0) time += Math.min(0.1, (now - last) / 1000);
    last = now;
    update();
    draw();
    if (reduced()) return 0;
    return transAt >= 0 && time - transAt < 0.4 ? 60 : 30;
  }, 2);
  function wake(fps) {
    if (reduced()) {
      draw();
      return;
    }
    anim.wake(fps);
  }

  function update() {
    // Layout transition.
    const L = LAYOUTS[chapter];
    if (transAt >= 0) {
      const e = ease(span(time, transAt, 0.4));
      for (const key of KEYS) cur[key] = lerp(from[key], L[key], e);
      if (e >= 1) transAt = -1;
    } else Object.assign(cur, L);
    const tau = time - chapterAt;

    if (chapter === 1) {
      if (auto && seqAt < 0 && time >= nextCycle) {
        startSeq([PLAY, PAUSE, SEEK][cycleIdx % 3]);
        cycleIdx++;
      }
      if (seqAt >= 0) {
        const s = time - seqAt;
        if (!seqApplied && s >= 0.78) applySeq();
        if (s >= 1.2) {
          seqAt = -1;
          if (queued >= 0) {
            startSeq(queued);
            queued = -1;
          } else if (auto) nextCycle = time + 2.0;
        }
      }
    }
    if (chapter === 2) {
      const l = tau % 6;
      if (l >= 2.0 && l < 4.2) setPill('Slowing down slightly to match the others');
      else if (l >= 4.2 && l < 5.4) setPill('Back to normal speed');
      else setPill('');
    }
    if (chapter === 3) {
      if (!ch4Played && tau >= 1.34) {
        setPaused(false);
        ch4Played = true;
      }
      if (tau >= 1.8) bubble.classList.add('on');
    }
  }

  // ---- drawing ------------------------------------------------------------------------------
  // What does not move once a chapter has settled (ground, links, bezels, avatars and tags, the
  // track labels, the node's cookie) is painted once into a layer; a frame is that layer plus the
  // films, the cues and the dot.
  let layer = null, layerKey = '', fontGen = 0;

  function bezel(g, d, a, dy) {
    const x = d.x, y = d.y + dy;
    g.globalAlpha = a;
    g.fillStyle = C.high;
    if (d.kind === 'tv') {
      g.fillRect(X(x + d.w / 2 - 3), Y(y + d.h + 4), 6 * k, 6 * k);
      roundRect(g, X(x + d.w / 2 - 20), Y(y + d.h + 10), 40 * k, 3 * k, 1.5 * k);
      g.fill();
    }
    const top = d.kind === 'browser' ? 12 : 4;
    roundRect(g, X(x - 4), Y(y - top), (d.w + 8) * k, (d.h + top + 4) * k, (d.kind === 'phone' ? 10 : 6) * k);
    g.fillStyle = C.low;
    g.fill();
    g.lineWidth = Math.max(1, 1.4 * k);
    g.strokeStyle = C.rule;
    g.stroke();
    if (d.kind === 'browser') {
      g.fillStyle = C.outline;
      for (let i = 0; i < 3; i++) {
        g.beginPath();
        g.arc(X(x + 4 + i * 6), Y(y - 6), 1.6 * k, 0, Math.PI * 2);
        g.fill();
      }
      roundRect(g, X(x + 24), Y(y - 9), (d.w - 30) * k, 6 * k, 3 * k);
      g.fillStyle = C.high;
      g.fill();
    }
  }

  function film(d, a, dy, reveal) {
    const sx = X(d.x), sy = Y(d.y + dy), sw = d.w * k, sh = d.h * k;
    ctx.save();
    roundRect(ctx, sx, sy, sw, sh, (d.kind === 'phone' ? 7 : 2) * k);
    ctx.clip();
    ctx.globalAlpha = a;
    ctx.fillStyle = C.ground;
    ctx.fillRect(sx, sy, sw, sh);
    if (reveal > 0) {
      if (reveal < 1) {
        ctx.beginPath();
        ctx.arc(sx + sw / 2, sy + sh / 2, Math.hypot(sw, sh) * 0.5 * reveal, 0, Math.PI * 2);
        ctx.clip();
      }
      drawFilm(ctx, sx, sy, sw, sh, media(), true);
      if (paused) drawPaused(ctx, sx, sy, sw, sh);
    }
    ctx.restore();
  }

  function cue(kind, x0, y0, x1, y1, p, lift) {
    curvePoint(x0, y0, x1, y1, lift, p, pt);
    const hx = X(pt.x), hy = Y(pt.y);
    ctx.globalAlpha = 1;
    if (kind === SEEK) {
      ctx.font = fTag;
      const tw = ctx.measureText(SEEK_LABEL).width;
      const w = tw + 22 * k, h = 15 * k;
      roundRect(ctx, hx - w / 2, hy - h / 2, w, h, h / 2);
      ctx.fillStyle = C.cue;
      ctx.fill();
      drawGlyph(ctx, SEEK, hx - w / 2 + 8 * k, hy, 3.2 * k, C.onCue);
      ctx.fillStyle = C.onCue;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(SEEK_LABEL, hx - w / 2 + 14 * k, hy + 0.5 * k);
    } else {
      roundRect(ctx, hx - 11 * k, hy - 7.5 * k, 22 * k, 15 * k, 7.5 * k);
      ctx.fillStyle = C.cue;
      ctx.fill();
      drawGlyph(ctx, kind, hx + (kind === PLAY ? 0.8 * k : 0), hy, 4 * k, C.onCue);
    }
  }

  function nodeSprite(g, L) {
    if (!sprite || L.na <= 0) return;
    g.globalAlpha = L.na;
    const s = L.nr * 2;
    g.drawImage(sprite, X(L.nx - L.nr), Y(L.ny - L.nr), s * k, s * k);
  }

  function nodeDot(L, beatT) {
    if (L.na <= 0) return;
    // The live dot, Beating: 1 -> 1.3 (120 ms) -> 1 (220 ms), and a ring that leaves it and fades.
    let sc = 1;
    if (beatT >= 0) {
      if (beatT < 0.12) sc = 1 + 0.3 * outCubic(beatT / 0.12);
      else if (beatT < 0.34) sc = 1.3 - 0.3 * ease((beatT - 0.12) / 0.22);
    }
    const s = L.nr * 2;
    const dx = L.nx - L.nr + (206 / 256) * s, dy = L.ny - L.nr + (50 / 256) * s, dr = (22 / 256) * s;
    ctx.globalAlpha = L.na;
    ctx.beginPath();
    ctx.arc(X(dx), Y(dy), dr * k * sc, 0, Math.PI * 2);
    ctx.fillStyle = C.cue;
    ctx.fill();
    if (beatT >= 0 && beatT < 0.6) {
      const q = beatT / 0.6;
      ctx.globalAlpha = 0.8 * (1 - q) * L.na;
      ctx.beginPath();
      ctx.arc(X(dx), Y(dy), dr * k * (1 + 2.6 * decel(q)), 0, Math.PI * 2);
      ctx.strokeStyle = C.cue;
      ctx.lineWidth = 2 * k;
      ctx.stroke();
    }
  }

  function dotOf(x, y, r) {
    const s = r * 2;
    pt.x = x - r + (206 / 256) * s;
    pt.y = y - r + (50 / 256) * s;
    return pt;
  }

  function settled(tau) {
    if (reduced()) return true;
    if (transAt >= 0) return false;
    if (chapter === 0) return tau > 1.3; // the source tokens have landed
    if (chapter === 1) return time - linksAt > 0.45; // the dashed links are drawn
    if (chapter === 3) return tau > 1.25; // every Ready tag has popped
    return true;
  }

  function drawStatic(g, L, tau, rm) {
    g.globalAlpha = 1;
    g.fillStyle = C.ground;
    g.fillRect(0, 0, canvas.width, canvas.height);
    // Dashed links from the node to each device (chapter 2), drawn over 400 ms.
    if (L.links > 0.01) {
      const p = rm || chapter !== 1 ? 1 : ease(span(time, linksAt, 0.4));
      dash[0] = dash[1] = 4 * pxScale;
      g.setLineDash(dash);
      g.lineWidth = Math.max(1, 1.2 * pxScale);
      g.strokeStyle = C.rule;
      g.globalAlpha = L.links;
      for (let i = 0; i < 3; i++) {
        const d = DEV[i];
        const x0 = L.nx, y0 = L.ny + L.nr * 0.7, x1 = d.x + d.w / 2, y1 = d.y + L.dy - (d.kind === 'browser' ? 12 : 4);
        g.beginPath();
        g.moveTo(X(x0), Y(y0));
        g.lineTo(X(lerp(x0, x1, p)), Y(lerp(y0, y1, p)));
        g.stroke();
      }
      g.setLineDash(noDash);
    }
    if (L.dev > 0.01) for (let i = 0; i < 3; i++) bezel(g, DEV[i], L.dev, L.dy);
    if (L.tracks > 0.01) trackBase(g, L.tracks);
    if (L.av > 0.01) drawAvatars(g, L.av, rm ? 9 : tau);
    nodeSprite(g, L);
    g.globalAlpha = 1;
  }

  function draw() {
    if (!sprite) return;
    const L = cur;
    const tau = time - chapterAt;
    const rm = reduced();
    if (settled(tau)) {
      const key = chapter + ':' + canvas.width + 'x' + canvas.height + ':' + fontGen + ':' + (rm ? 1 : 0);
      if (key !== layerKey) {
        if (!layer) layer = document.createElement('canvas');
        layer.width = canvas.width;
        layer.height = canvas.height;
        drawStatic(layer.getContext('2d'), L, tau, rm);
        layerKey = key;
      }
      ctx.globalAlpha = 1;
      ctx.drawImage(layer, 0, 0);
    } else {
      layerKey = '';
      drawStatic(ctx, L, tau, rm);
    }

    // Films and their source tokens.
    if (L.dev > 0.01) {
      for (let i = 0; i < 3; i++) {
        const d = DEV[i];
        let reveal = 1, shrink = 1, rise = 1;
        if (chapter === 0 && !rm) {
          const st = i * 0.15;
          rise = ease(span(tau, st, 0.4));
          reveal = decel(span(tau, st + 0.4, 0.3));
          shrink = ease(span(tau, st + 0.7, 0.22));
        }
        film(d, L.dev, L.dy, reveal);
        // The token rises straight up from below the canvas into the screen, then shrinks to a
        // 14 px badge in the corner. It is anchored there and bobs 2 px when a cue lands.
        let bob = 0;
        if (chapter === 1 && seqAt >= 0) {
          const s = time - seqAt - 0.78;
          if (s >= 0 && s < 0.3) bob = -2 * Math.sin((s / 0.3) * Math.PI);
        }
        const cx = d.x + d.w / 2, cy = d.y + L.dy + d.h / 2;
        const bx = d.x + 9, by = d.y + L.dy + d.h - 11;
        const tx = shrink < 1 ? lerp(cx, bx, shrink) : bx;
        const ty = shrink < 1 ? lerp(lerp(H + 30, cy, rise), by, shrink) : by;
        const size = lerp(24, 14 * (pxScale / k), shrink);
        if (rise > 0) {
          ctx.globalAlpha = L.dev;
          drawSource(ctx, d.src, X(tx), Y(ty) + bob * pxScale, size * k, shrink < 1 ? C.accent : C.surface, shrink < 1 ? C.onAccent : C.ink);
        }
      }
    }

    // Chapter 2: the cue's trip, Leo -> theatre -> everyone, landing together.
    let beatT = -1;
    if (chapter === 1 && seqAt >= 0 && !rm) {
      const s = time - seqAt;
      const leo = DEV[LEO];
      dotOf(L.nx, L.ny, L.nr);
      const nx = pt.x, ny = pt.y;
      if (s < 0.3) cue(seqKind, leo.x + leo.w / 2, leo.y - 12, nx, ny, ease(s / 0.3), 0.15);
      if (s >= 0.3) beatT = s - 0.3;
      if (s >= 0.42 && s < 0.78) {
        const p = ease((s - 0.42) / 0.36);
        cue(seqKind, nx, ny, DEV[0].x + DEV[0].w / 2, DEV[0].y - 4, p, 0.12);
        cue(seqKind, nx, ny, DEV[2].x + DEV[2].w / 2, DEV[2].y - 4, p, 0.12);
      }
      if (s >= 0.78 && s < 1.38) {
        const q = outCubic((s - 0.78) / 0.6);
        ctx.strokeStyle = C.cue;
        ctx.lineWidth = 2 * k;
        ctx.globalAlpha = 0.6 * (1 - (s - 0.78) / 0.6);
        for (let i = 0; i < 3; i++) {
          const d = DEV[i];
          ctx.beginPath();
          ctx.arc(X(d.x + d.w / 2), Y(d.y + d.h / 2), Math.max(d.w, d.h) * 0.5 * k * (0.2 + 1.4 * q), 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    if (chapter === 3 && !rm && tau >= 1.1) beatT = tau - 1.1;

    // Chapter 3: Room and You, with drift correction.
    if (L.tracks > 0.01) drawTracks(L.tracks, rm ? 0 : tau % 6);

    nodeDot(L, beatT);
    ctx.globalAlpha = 1;
  }

  function trackBase(g, a) {
    g.globalAlpha = a;
    g.font = fSmall;
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (let i = 0; i < 2; i++) {
      const y = i ? TRACK.you : TRACK.room;
      g.fillStyle = C.dim;
      g.fillText(i ? 'You' : 'Screen', X(TRACK.x0 - 10), Y(y));
      g.fillStyle = 'rgba(230,225,233,0.12)';
      roundRect(g, X(TRACK.x0), Y(y - 2), (TRACK.x1 - TRACK.x0) * k, 4 * k, 2 * k);
      g.fill();
    }
  }

  function drawTracks(a, l) {
    // "You" creeps ahead from 1.0 s, the notice shows at 2.0 s, and You eases back by 3.6 s.
    let drift = 0;
    if (l >= 1 && l < 2) drift = 2.4 * (l - 1);
    else if (l >= 2 && l < 3.6) drift = 2.4 * (1 - ease((l - 2) / 1.6));
    const m = media();
    const pxs = 9; // units per second of media time
    const xc = (TRACK.x0 + TRACK.x1) / 2;
    ctx.globalAlpha = a;
    for (let i = 0; i < 2; i++) {
      const y = i ? TRACK.you : TRACK.room;
      const off = i ? drift : 0;
      // Ticks every 5 s of media time scroll past.
      ctx.fillStyle = C.rule;
      const first = Math.ceil((m - (xc - TRACK.x0) / pxs) / 5) * 5;
      for (let s = first; ; s += 5) {
        const x = xc + (s - m) * pxs;
        if (x > TRACK.x1) break;
        ctx.fillRect(X(x) - 0.5 * pxScale, Y(y + 6), Math.max(1, pxScale), 4 * k);
      }
      const px = xc + off * pxs;
      ctx.fillStyle = i ? C.cue : C.accent;
      roundRect(ctx, X(TRACK.x0), Y(y - 2), (px - TRACK.x0) * k, 4 * k, 2 * k);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(X(px), Y(y), 5.5 * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = fTag;
      ctx.fillStyle = C.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(timecode(m + off), X(px), Y(y - 9));
    }
  }

  function drawAvatars(g, a, tau) {
    for (let i = 0; i < 3; i++) {
      const d = DEV[i];
      const cx = d.x + d.w / 2 - 20, cy = 246;
      g.globalAlpha = a;
      g.save();
      g.translate(X(cx), Y(cy));
      g.scale(14 * k, 14 * k);
      g.fillStyle = C.accentBox;
      g.fill(lobePath(9, 0.09));
      g.restore();
      g.font = fAv;
      g.fillStyle = C.onAccentBox;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(LETTERS[i], X(cx), Y(cy + 0.5));
      // "Ready" pops one at a time, 200 ms apart, with a spring from 0.8 to 1.
      const p = span(tau, 0.3 + i * 0.2, 0.45);
      if (p > 0) {
        const sc = 0.8 + 0.2 * spring(p);
        g.save();
        g.globalAlpha = a * Math.min(1, p * 4);
        g.translate(X(cx + 40), Y(cy));
        g.scale(sc, sc);
        roundRect(g, -20 * k, -8.5 * k, 40 * k, 17 * k, 8.5 * k);
        g.fillStyle = C.ready;
        g.fill();
        g.font = fTag;
        g.fillStyle = C.ground;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('Ready', 0, 0.5 * k);
        g.restore();
      }
    }
  }

  // ---- observers ----------------------------------------------------------------------------
  let io = null;
  function observeChapters() {
    if (io) io.disconnect();
    // The middle band of the viewport (-45%/-45%). Where the canvas is a band across the top
    // (below 1024, not landscape), the band sits in the middle of the part below it instead.
    let margin = '-45% 0px -45% 0px';
    const band = matchMedia('(max-width: 1023px) and (min-height: 481px), (max-width: 1023px) and (orientation: portrait)').matches;
    if (band) {
      const vh = window.innerHeight || 1;
      const bottom = stage.getBoundingClientRect().height + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-h')) || 56);
      const mid = (bottom + vh) / 2 / vh;
      const top = Math.max(0, mid - 0.05) * 100, bot = Math.max(0, 1 - mid - 0.05) * 100;
      margin = `-${top.toFixed(1)}% 0px -${bot.toFixed(1)}% 0px`;
    }
    io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) activate(blocks.indexOf(e.target));
      },
      { rootMargin: margin },
    );
    blocks.forEach((b) => io.observe(b));
  }
  observeChapters();
  let rto = 0;
  window.addEventListener('resize', () => {
    clearTimeout(rto);
    rto = setTimeout(observeChapters, 200);
  });

  new IntersectionObserver((entries) => {
    visible = entries[entries.length - 1].isIntersecting;
    anim.setVisible(visible);
    if (visible) {
      last = -1;
      wake(30);
    }
  }).observe(section);

  mqReduce.addEventListener('change', () => {
    if (reduced()) {
      anim.sleep();
      transAt = -1;
      Object.assign(cur, LAYOUTS[chapter]);
      endState(chapter);
    } else wake(30);
  });

  blocks[0].classList.add('is-active');
  stage.dataset.chapter = '1';
}
