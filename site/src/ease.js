// Easing curves from the brand's motion tokens (brief 1.4), as plain functions of 0..1.

function bezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t) => ((ax * t + bx) * t + cx) * t;
  const dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const e = sx(t) - x;
      if (Math.abs(e) < 1e-5) break;
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    if (t < 0 || t > 1) {
      // Bisection fallback for flat spots.
      let lo = 0, hi = 1;
      t = x;
      for (let i = 0; i < 20; i++) {
        const v = sx(t);
        if (Math.abs(v - x) < 1e-5) break;
        if (v < x) lo = t; else hi = t;
        t = (lo + hi) / 2;
      }
    }
    return ((ay * t + by) * t + cy) * t;
  };
}

/** --ease: cubic-bezier(.2, 0, 0, 1) */
export const ease = bezier(0.2, 0, 0, 1);
/** --ease-decel: cubic-bezier(.05, .7, .1, 1) */
export const decel = bezier(0.05, 0.7, 0.1, 1);
/** --ease-accel: cubic-bezier(.3, 0, .8, .15) */
export const accel = bezier(0.3, 0, 0.8, 0.15);

export const inOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const inCubic = (t) => t * t * t;
export const outCubic = (t) => 1 - Math.pow(1 - t, 3);

/** A light spring for pops (scale 0.8 -> 1): a damped overshoot that settles at 1. */
export const spring = (t) => {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return 1 - Math.exp(-6 * t) * Math.cos(9 * t);
};

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
/** Progress of `t` through the window [start, start + dur], clamped to 0..1. */
export const span = (t, start, dur) => clamp01((t - start) / dur);
