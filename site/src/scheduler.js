// One requestAnimationFrame loop for every 2D canvas on the page (brief 3.7, shared rules).
//
// An animator is ticked only while it is visible (its owner sets that from an IntersectionObserver)
// and awake. Its frame(now) returns the frame rate it wants next (30 for loops, 60 during a layout
// transition) or 0 to sleep until woken. At most two animators tick in the same frame, the loop
// never runs faster than 60 fps (a rAF tick less than 15 ms after the last is skipped), and a hidden
// tab runs nothing at all.

const animators = [];
let raf = 0;
let last = 0;

function loop(now) {
  raf = 0;
  if (document.hidden) return;
  if (now - last < 15) {
    raf = requestAnimationFrame(loop);
    return;
  }
  last = now;
  let ticked = 0;
  let pending = false;
  for (let i = 0; i < animators.length; i++) {
    const a = animators[i];
    if (!a.visible || !a.awake) continue;
    if (ticked >= 2) {
      pending = true;
      continue;
    }
    ticked++;
    if (now - a.last >= 1000 / a.fps - 4) {
      a.last = now;
      const fps = a.frame(now);
      if (!fps) a.awake = false;
      else a.fps = fps;
    }
    if (a.awake) pending = true;
  }
  if (pending) raf = requestAnimationFrame(loop);
}

function kick() {
  if (!raf && !document.hidden) raf = requestAnimationFrame(loop);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  } else {
    for (const a of animators) a.last = 0;
    kick();
  }
});

/**
 * Registers an animator. `frame(now)` draws one frame and returns the next frame rate (or 0).
 * Lower `priority` numbers win when more than two want to run at once.
 */
export function animate(frame, priority = 10) {
  const a = {
    frame,
    priority,
    fps: 30,
    last: 0,
    visible: false,
    awake: false,
    setVisible(v) {
      a.visible = v;
      if (v && a.awake) kick();
    },
    wake(fps = 30) {
      a.fps = Math.max(a.fps, fps);
      if (!a.awake) {
        a.awake = true;
        a.fps = fps;
        a.last = 0;
      }
      if (a.visible) kick();
    },
    sleep() {
      a.awake = false;
    },
    remove() {
      const i = animators.indexOf(a);
      if (i >= 0) animators.splice(i, 1);
    },
  };
  animators.push(a);
  animators.sort((x, y) => x.priority - y.priority);
  return a;
}

/** Runs fn in an idle slice (requestIdleCallback with a 1500 ms timeout, or a timer). */
export function idle(fn, timeout = 1500) {
  if ('requestIdleCallback' in window) return requestIdleCallback(fn, { timeout });
  return setTimeout(fn, 1);
}
export const nextIdle = () => new Promise((r) => idle(() => r()));
