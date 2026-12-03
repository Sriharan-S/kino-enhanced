// S6 "Screens your way": the tabs (WAI-ARIA tabs), the theatre diagram (canvas 2D) and the
// theatres chip, read from the directory's own servers.json (brief 3.5 S6, 3.7).

import { animate } from './scheduler.js';
import { C, font, fitCanvas, roundRect, onFont } from './canvas.js';
import { ease, span, lerp } from './ease.js';

const SAMPLES = 180;
const LOBBY = 0, PRIVATE = 1, THEATRES = 2;

// Hub outlines in polar form, r(θ) as a fraction of R.
const SHAPES = [
  (th) => 1 + 0.075 * Math.cos(9 * th), // Lobby: the cookie
  (th) => 1 + 0.06 * Math.cos(8 * th), // Private: Sunny, outlined
  (th) => 0.8 + 0.2 * Math.cos(4 * th), // Theatres: a four-leaf clover
];
const FILL = [1, 0, 1];
// The card over the hub, per tab. The code is made up, in the real alphabet (Crockford base32).
const CARDS = ['friday-film · 3 watching · 24 ms', 'Code 7KQ4PX', 'Aurora · Nova'];
// The lock: open on a public screen, shut on a private one, gone for the theatres.
const LOCK = [1, 1, 0];
const LOCK_OPEN = [1, 0, 0];

function radii(shape, out) {
  for (let i = 0; i < SAMPLES; i++) out[i] = SHAPES[shape]((i / SAMPLES) * Math.PI * 2);
  return out;
}

export function initServers() {
  const section = document.getElementById('screens');
  if (!section) return;
  const tabs = [...section.querySelectorAll('[role="tab"]')];
  const panels = tabs.map((t) => document.getElementById(t.getAttribute('aria-controls')));
  const canvas = section.querySelector('.diagram-canvas');
  const box = section.querySelector('.diagram');
  const mqReduce = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => mqReduce.matches;
  let current = 0;

  // ---- tabs ---------------------------------------------------------------------------------
  function select(i, focus) {
    if (i === current && !focus) return;
    const prev = current;
    current = i;
    tabs.forEach((t, j) => {
      const on = j === i;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    panels.forEach((p, j) => {
      if (j === i) {
        p.hidden = false;
        p.classList.remove('enter-left', 'enter-right');
        if (!reduced() && prev !== i) {
          p.classList.add(j > prev ? 'enter-right' : 'enter-left');
          // Next frame: let it slide in and fade from the offset.
          requestAnimationFrame(() => requestAnimationFrame(() => p.classList.remove('enter-left', 'enter-right')));
        }
      } else p.hidden = true;
    });
    if (focus) tabs[i].focus();
    if (canvas) morphTo(i);
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(i, false));
    t.addEventListener('keydown', (e) => {
      let n = -1;
      if (e.key === 'ArrowRight') n = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') n = (i + tabs.length - 1) % tabs.length;
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = tabs.length - 1;
      if (n >= 0) {
        e.preventDefault();
        select(n, true);
      }
    });
  });
  // With JS on, only the selected panel shows.
  panels.forEach((p, j) => (p.hidden = j !== 0));

  // ---- theatres chip ------------------------------------------------------------------------
  const chip = section.querySelector('.live-chip');
  let asked = false;
  const near = new IntersectionObserver(
    (entries) => {
      if (asked || !entries.some((e) => e.isIntersecting)) return;
      asked = true;
      near.disconnect();
      askTheatres(chip);
    },
    { rootMargin: '400px 0px' },
  );
  if (chip) near.observe(section);

  // ---- the diagram ----------------------------------------------------------------------------
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { alpha: false });
  const rFrom = new Float32Array(SAMPLES), rTo = new Float32Array(SAMPLES), rNow = new Float32Array(SAMPLES);
  radii(LOBBY, rTo);
  rNow.set(rTo);
  rFrom.set(rTo);
  let fillFrom = 1, fillTo = 1, fillNow = 1;
  let shape = LOBBY, prevShape = LOBBY, morphAt = -1, shapeAt = -10;
  let time = 0, last = -1;
  let k = 1, ox = 0, oy = 0, px = 1, W = 400, H = 250;
  let f13 = '', f11 = '';

  function morphTo(i) {
    rFrom.set(rNow);
    radii(i, rTo);
    fillFrom = fillNow;
    fillTo = FILL[i];
    prevShape = shape;
    shape = i;
    shapeAt = reduced() ? -10 : time;
    morphAt = reduced() ? -1 : time;
    if (reduced()) {
      rNow.set(rTo);
      fillNow = fillTo;
      draw();
    } else anim.wake(60);
  }

  function onSize(w, h, cw) {
    px = w / cw;
    H = w / h > 1.45 ? 250 : 300;
    k = Math.min(w / W, h / H);
    ox = (w - W * k) / 2;
    oy = (h - H * k) / 2;
    f13 = font(13 * px);
    f11 = font(11.5 * px);
    draw();
  }
  fitCanvas(canvas, onSize);
  onFont(() => {
    f13 = font(13 * px);
    f11 = font(11.5 * px);
    draw();
  });
  const X = (u) => ox + u * k;
  const Y = (v) => oy + v * k;

  function nodes() {
    // Four players around the hub (unit space W x H).
    const cy = H / 2 + 6;
    return [
      { x: 64, y: cy - 58, kind: 'monitor' },
      { x: 336, y: cy - 58, kind: 'browser' },
      { x: 92, y: cy + 74, kind: 'laptop' },
      { x: 308, y: cy + 74, kind: 'browser' },
    ];
  }

  function device(n, a) {
    const x = X(n.x), y = Y(n.y);
    const s = k;
    let w = 30, h = 22, r = 4, pad = 2.5, top = 2.5;
    if (n.kind === 'monitor') { w = 40; h = 24; r = 3; }
    if (n.kind === 'laptop') { w = 32; h = 21; r = 3; }
    if (n.kind === 'browser') { w = 36; h = 26; r = 3.5; top = 7; }
    const x0 = x - (w / 2) * s, y0 = y - (h / 2) * s;
    ctx.globalAlpha = a;
    // Stand or base under the frame.
    ctx.fillStyle = C.outline;
    if (n.kind === 'monitor') {
      ctx.fillRect(x - 1 * s, y0 + h * s, 2 * s, 4 * s);
      ctx.fillRect(x - 9 * s, y0 + (h + 4) * s, 18 * s, 2 * s);
    } else if (n.kind === 'laptop') {
      ctx.fillRect(x - 20 * s, y0 + h * s, 40 * s, 2.5 * s);
    }
    roundRect(ctx, x0, y0, w * s, h * s, r * s);
    ctx.fillStyle = C.top;
    ctx.fill();
    ctx.lineWidth = Math.max(1, 1.4 * s);
    ctx.strokeStyle = C.outline;
    ctx.stroke();
    // The screen inside the frame.
    roundRect(ctx, x0 + pad * s, y0 + top * s, (w - pad * 2) * s, (h - top - pad) * s, Math.max(1, (r - 2) * s));
    ctx.fillStyle = C.accentBox;
    ctx.fill();
    if (n.kind === 'browser') {
      ctx.fillStyle = C.outline;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(x0 + (4 + i * 3.6) * s, y0 + 3.6 * s, 1.1 * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function hubPath(cx, cy, R) {
    ctx.beginPath();
    for (let i = 0; i < SAMPLES; i++) {
      const th = (i / SAMPLES) * Math.PI * 2;
      const r = R * rNow[i];
      const x = cx + Math.sin(th) * r, y = cy - Math.cos(th) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function lock(x, y, open, a) {
    const s = k;
    ctx.globalAlpha = a;
    ctx.beginPath();
    ctx.arc(x, y, 13 * s, 0, Math.PI * 2);
    ctx.fillStyle = C.ground;
    ctx.fill();
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.8 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    // Shackle: lifted and turned when open.
    const lift = open ? 3 * s : 0;
    ctx.arc(x, y - 2 * s - lift, 4 * s, Math.PI, open ? Math.PI * 1.85 : 0);
    if (!open) ctx.lineTo(x + 4 * s, y + 1 * s);
    ctx.moveTo(x - 4 * s, y - 2 * s - lift);
    ctx.lineTo(x - 4 * s, y + 1 * s);
    ctx.stroke();
    roundRect(ctx, x - 6 * s, y, 12 * s, 9 * s, 2 * s);
    ctx.fillStyle = C.ink;
    ctx.fill();
  }

  function card(label, cx, top, show, a) {
    ctx.font = f11;
    const tw = ctx.measureText(label).width;
    const w = tw + 20 * px, h = 26 * k * show;
    const x = X(cx) - w / 2, y = Y(top) - h;
    ctx.globalAlpha = a * show;
    roundRect(ctx, x, y, w, h, Math.min(h / 2, 10 * k));
    ctx.fillStyle = C.high;
    ctx.fill();
    if (show > 0.6) {
      ctx.globalAlpha = (a * (show - 0.6)) / 0.4;
      ctx.fillStyle = C.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, X(cx), y + h / 2);
    }
  }

  function draw() {
    const cw = canvas.width, ch = canvas.height;
    ctx.globalAlpha = 1;
    ctx.fillStyle = C.low;
    ctx.fillRect(0, 0, cw, ch);
    const R = 44;
    const cx = W / 2, cy = H / 2 + 6;
    const ns = nodes();
    const rm = reduced();
    // 0 -> 1 over the 400 ms after a tab change: the old card and lock go, the new ones come.
    const out = rm ? 1 : ease(span(time, shapeAt, 0.2));
    const inn = rm ? 1 : ease(span(time, shapeAt + 0.2, 0.3));

    // Links and packets: one packet every 900 ms on each link, each trip 600 ms.
    for (let i = 0; i < ns.length; i++) {
      const n = ns[i];
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = C.rule;
      ctx.lineWidth = Math.max(1, 1.5 * k);
      ctx.beginPath();
      ctx.moveTo(X(cx), Y(cy));
      ctx.lineTo(X(n.x), Y(n.y));
      ctx.stroke();
      if (!rm) {
        const phase = ((time + i * 0.23) % 0.9) / 0.6;
        if (phase <= 1) {
          const p = ease(phase);
          const q = i % 2 === 0 ? p : 1 - p;
          ctx.beginPath();
          ctx.arc(X(lerp(cx, n.x, q)), Y(lerp(cy, n.y, q)), 3.6 * k, 0, Math.PI * 2);
          ctx.fillStyle = C.cue;
          ctx.globalAlpha = phase < 0.15 ? phase / 0.15 : phase > 0.85 ? (1 - phase) / 0.15 : 1;
          ctx.fill();
        }
      }
    }

    // The hub.
    ctx.globalAlpha = 1;
    hubPath(X(cx), Y(cy), R * k);
    if (fillNow > 0.01) {
      ctx.globalAlpha = fillNow;
      ctx.fillStyle = C.accent;
      ctx.fill();
    }
    ctx.globalAlpha = 1 - fillNow * 0.999;
    ctx.lineWidth = 2.5 * k;
    ctx.strokeStyle = C.accent;
    ctx.stroke();

    // The lock and the card: the previous tab's fade out, then the current tab's fade in.
    const cardTop = cy - R - 18;
    if (out < 1) {
      if (LOCK[prevShape]) lock(X(cx + R * 0.78), Y(cy - R * 0.78), LOCK_OPEN[prevShape] === 1, 1 - out);
      card(CARDS[prevShape], cx, cardTop, 1, 1 - out);
    }
    if (inn > 0) {
      if (LOCK[shape]) lock(X(cx + R * 0.78), Y(cy - R * 0.78), LOCK_OPEN[shape] === 1, inn);
      card(CARDS[shape], cx, cardTop, inn, inn);
    }

    // Players on top of their links.
    for (const n of ns) device(n, 1);
    ctx.globalAlpha = 1;
  }

  const anim = animate((now) => {
    if (last >= 0) time += Math.min(0.1, (now - last) / 1000);
    last = now;
    if (morphAt >= 0) {
      const e = ease(span(time, morphAt, 0.4));
      for (let i = 0; i < SAMPLES; i++) rNow[i] = lerp(rFrom[i], rTo[i], e);
      fillNow = lerp(fillFrom, fillTo, e);
      if (time - morphAt >= 0.8) morphAt = -1;
    }
    draw();
    if (reduced()) return 0;
    return morphAt >= 0 || time - shapeAt < 0.9 ? 60 : 30;
  }, 3);

  new IntersectionObserver((entries) => {
    const v = entries[entries.length - 1].isIntersecting;
    anim.setVisible(v);
    if (v) {
      last = -1;
      if (!reduced()) anim.wake(30);
      else draw();
    }
  }).observe(box);

  mqReduce.addEventListener('change', () => {
    if (reduced()) {
      anim.sleep();
      morphAt = -1;
      shapeAt = -10;
      rNow.set(rTo);
      fillNow = fillTo;
      draw();
    } else anim.wake(30);
  });
}

/**
 * The theatres chip: the names from the directory's servers.json, which this page is served next
 * to (same origin, no CORS involved). Shows only when the file loads and lists at least one valid
 * theatre; any failure or a 4 s timeout leaves it hidden.
 */
async function askTheatres(chip) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const res = await fetch('/servers.json', { signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    const data = await res.json();
    if (!data || data.version !== 1 || !Array.isArray(data.theatres)) return;
    const names = [];
    for (const t of data.theatres) {
      const name = t && typeof t.name === 'string' ? t.name.trim() : '';
      if (name && name.length <= 40 && !names.includes(name)) names.push(name);
    }
    if (!names.length) return;
    const list = names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
    chip.querySelector('.live-text').textContent =
      (names.length === 1 ? '1 free theatre: ' : names.length + ' free theatres: ') + list;
    chip.hidden = false;
  } catch {
    /* failure or timeout: the chip stays hidden */
  } finally {
    clearTimeout(timer);
  }
}
