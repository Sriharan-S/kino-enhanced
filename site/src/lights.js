// S11 closing band: "lights down" (brief 3.5 S11). Plays once, 1.6 s, when half the canvas is
// visible: the four mini screens dim to black (staggered 60 ms), then only the cookie and its dot
// remain, then the dot Beats once. Reduced motion shows the end frame.

import { animate } from './scheduler.js';
import { C, fitCanvas, badgeSprite, roundRect, drawFilm, hexA } from './canvas.js';
import { SCREENS, VIEW_W, VIEW_H, badgeBox, dotPoint, bezelRect, SEEK_TO } from './composition.js';
import { ease, outCubic, decel, span } from './ease.js';

export function initLights() {
  const canvas = document.querySelector('.lights-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const mqReduce = matchMedia('(prefers-reduced-motion: reduce)');
  let k = 1, ox = 0, oy = 0, sprite = null;
  let t = 0, start = -1, played = false;

  function onSize(w, h) {
    k = Math.min(w / VIEW_W, h / VIEW_H);
    ox = (w - VIEW_W * k) / 2;
    oy = (h - VIEW_H * k) / 2;
    sprite = badgeSprite(badgeBox().w * k, C.accent);
    draw();
  }
  fitCanvas(canvas, onSize);
  const X = (u) => ox + u * k;
  const Y = (v) => oy + v * k;

  function draw() {
    if (!sprite) return;
    const time = mqReduce.matches ? 1.6 : t;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Screens dim to black, 60 ms apart (0-900 ms); bezels fade by 1300 ms.
    const frameAway = ease(span(time, 0.9, 0.4));
    for (let i = 0; i < 4; i++) {
      const s = SCREENS[i];
      const r = bezelRect(i);
      ctx.globalAlpha = 1 - frameAway;
      if (ctx.globalAlpha > 0.01) {
        roundRect(ctx, X(r.x), Y(r.y), r.w * k, r.h * k, r.r * k);
        ctx.fillStyle = C.surface;
        ctx.fill();
        ctx.strokeStyle = C.rule;
        ctx.lineWidth = Math.max(1, 1.5 * k);
        ctx.stroke();
        drawFilm(ctx, X(s.x), Y(s.y), s.w * k, s.h * k, SEEK_TO, true);
        const dim = ease(span(time, i * 0.06, 0.72));
        ctx.fillStyle = 'rgba(0,0,0,' + dim.toFixed(3) + ')';
        ctx.fillRect(X(s.x), Y(s.y), s.w * k, s.h * k);
      }
    }
    ctx.globalAlpha = 1;
    const b = badgeBox();
    ctx.drawImage(sprite, X(b.x), Y(b.y), b.w * k, b.h * k);
    const d = dotPoint();
    // The Beat: 1 -> 1.3 (120 ms) -> 1 (220 ms), and a ring that leaves the dot.
    const bt = time - 1.3;
    let sc = 1;
    if (bt >= 0 && bt < 0.12) sc = 1 + 0.3 * outCubic(bt / 0.12);
    else if (bt >= 0.12 && bt < 0.34) sc = 1.3 - 0.3 * ease((bt - 0.12) / 0.22);
    ctx.beginPath();
    ctx.arc(X(d.x), Y(d.y), d.r * k * sc, 0, Math.PI * 2);
    ctx.fillStyle = C.cue;
    ctx.fill();
    if (bt >= 0 && bt < 0.3 && !mqReduce.matches) {
      const q = bt / 0.3;
      ctx.beginPath();
      ctx.arc(X(d.x), Y(d.y), d.r * k * (1 + 2.4 * decel(q)), 0, Math.PI * 2);
      ctx.strokeStyle = hexA(C.cue, 0.8 * (1 - q));
      ctx.lineWidth = 2 * k;
      ctx.stroke();
    }
  }

  const anim = animate((now) => {
    if (start < 0) start = now;
    t = (now - start) / 1000;
    draw();
    return t >= 1.6 ? 0 : 60;
  }, 4);

  new IntersectionObserver(
    (entries) => {
      const e = entries[entries.length - 1];
      anim.setVisible(e.isIntersecting);
      if (e.isIntersecting && !played) {
        played = true;
        if (mqReduce.matches) draw();
        else anim.wake(60);
      }
    },
    { threshold: 0.5 },
  ).observe(canvas);
  mqReduce.addEventListener('change', draw);
}
