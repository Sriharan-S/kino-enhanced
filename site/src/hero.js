// The hero stage controller (brief 3.5 S3, 3.6, 3.9): picks the tier, owns the shared timeline and
// clock, wires the Stop control, taps on screens and the caption, and loads the three.js view
// lazily. Renderers only draw; see hero3d.js for the contract.

import { createTimeline, createFrame, CAPTIONS, CAPTION_SYNC } from './timeline.js';
import { VIEW_W, VIEW_H } from './composition.js';
import * as composition from './composition.js';
import { createHero2D } from './hero2d.js';
import { idle, nextIdle } from './scheduler.js';

const MOTION_KEY = 'kino.landing.motion';

function readStop() {
  try {
    return localStorage.getItem(MOTION_KEY) === 'off';
  } catch {
    return false;
  }
}
function saveStop(off) {
  try {
    localStorage.setItem(MOTION_KEY, off ? 'off' : 'on');
  } catch {
    /* storage can throw (private mode, blocked): the choice then lasts for this visit */
  }
}

/** The shared clock: seconds of story time, advancing only while a view renders. */
function createClock() {
  let last = -1;
  const c = {
    time: 0,
    tick(now) {
      if (last >= 0) c.time += Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      return c.time;
    },
    pause() {
      last = -1;
    },
    skip(sec) {
      c.time += sec;
    },
  };
  return c;
}

function webgl2Ok() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function lowData() {
  const nc = navigator.connection;
  if (nc && (nc.saveData || nc.effectiveType === '2g' || nc.effectiveType === 'slow-2g')) return true;
  return matchMedia('(prefers-reduced-data: reduce)').matches;
}

export function initHero(loaded) {
  const hero = document.getElementById('top');
  if (!hero) return;
  const stageBox = hero.querySelector('.stage-box');
  const stage = hero.querySelector('.stage');
  const fx = hero.querySelector('.stage-fx');
  const poster = hero.querySelector('.poster');
  const caps = hero.querySelectorAll('.caption span');
  const stopBtn = hero.querySelector('.stop');

  const mq = (q) => matchMedia(q);
  const mqReduce = mq('(prefers-reduced-motion: reduce)');
  const mqDesk = mq('(min-width: 1024px)');
  const mqLand = mq('(max-height: 480px) and (max-width: 1023px) and (orientation: landscape)');
  const mq768 = mq('(min-width: 768px)');
  const mqFine = mq('(pointer: fine)');

  const mode = () => (mqDesk.matches && !mqLand.matches ? 'backdrop' : 'box');
  const deviceCount = () => (mq768.matches && !mqLand.matches ? 4 : 3);

  let stopped = readStop();
  let view = null;
  let tier = 0; // 0 poster, 1 canvas 2D, 2 three.js
  let timeline = null;
  let clock = null;
  const frame = createFrame();
  let heroVisible = false;
  let started = false; // an animated tier was asked for
  let lostGL = false;
  let p = 0;
  let heroTop = 0, heroH = 1;
  let capShown = -1, capSlot = 0;
  let rest = -1;
  let fadeOut = -1;
  let running = false;

  // ---- the caption --------------------------------------------------------------------------
  function setCaption(i) {
    if (i === capShown) return;
    capShown = i;
    const next = caps[1 - capSlot];
    next.textContent = CAPTIONS[i];
    next.classList.add('on');
    caps[capSlot].classList.remove('on');
    capSlot = 1 - capSlot;
  }

  // ---- geometry -------------------------------------------------------------------------------
  function posterRect() {
    const s = fx.getBoundingClientRect();
    const r = poster.getBoundingClientRect();
    const k = Math.min(r.width / VIEW_W, r.height / VIEW_H);
    const w = VIEW_W * k, h = VIEW_H * k;
    return { x: r.left - s.left + (r.width - w) / 2, y: r.top - s.top + (r.height - h) / 2, w, h, scale: k };
  }
  function measure() {
    const r = hero.getBoundingClientRect();
    heroTop = r.top + window.scrollY;
    heroH = Math.max(1, r.height);
  }
  new ResizeObserver(() => {
    measure();
    relayout();
  }).observe(hero);

  let layoutPending = 0;
  function relayout() {
    if (layoutPending) return;
    layoutPending = requestAnimationFrame(() => {
      layoutPending = 0;
      const devices = deviceCount();
      if (timeline) timeline.setDevices(devices);
      if (view) view.layout({ mode: mode(), devices, width: fx.clientWidth, height: fx.clientHeight });
    });
  }

  // ---- the host the renderers see -------------------------------------------------------------
  function step(now) {
    const t = clock.tick(now);
    timeline.sample(t, frame);
    // Scroll reaction: cached offsets, read inside the frame (no scroll listener for this).
    p = Math.min(1, Math.max(0, (window.scrollY - heroTop) / heroH));
    frame.scroll = p;
    timeline.setAuto(p <= 0.5);
    const fo = p <= 0.7 ? 1 : 1 - (p - 0.7) / 0.3;
    if (Math.abs(fo - fadeOut) > 0.01) {
      fadeOut = fo;
      fx.style.opacity = fo >= 0.999 ? '' : fo.toFixed(3);
    }
    setCaption(frame.caption);
    if (frame.resting !== rest) {
      rest = frame.resting;
      if (view) view.setRest(!!rest);
    }
    return frame;
  }

  function pixelRatio(cssW, cssH) {
    const dpr = window.devicePixelRatio || 1;
    const fine = mqFine.matches;
    const cap = fine ? 2 : 1.5;
    const maxPixels = fine ? 3.0e6 : 1.6e6;
    const floor = cssW >= 2560 ? 0.75 : Math.min(1, dpr);
    return Math.max(floor, Math.min(dpr, cap, Math.sqrt(maxPixels / Math.max(1, cssW * cssH))));
  }

  function host(quality) {
    return {
      stage: fx,
      mode,
      get devices() {
        return deviceCount();
      },
      quality,
      pointer: mqFine.matches ? 'fine' : 'coarse',
      poster: posterRect,
      composition,
      timeline,
      clock,
      frame,
      step,
      pixelRatio,
      idle: nextIdle,
      fallback(reason) {
        if (reason === 'contextlost') lostGL = true;
        switchToT1();
      },
    };
  }

  // ---- running and stopping -------------------------------------------------------------------
  function shouldRun() {
    return !!view && heroVisible && !stopped && !document.hidden && !mqReduce.matches;
  }
  function sync() {
    if (!view) return;
    if (shouldRun()) {
      if (!running && clock) clock.pause();
      running = true;
      view.start();
    } else {
      running = false;
      view.stop();
      if (clock) clock.pause();
    }
  }

  function showView(v) {
    view = v;
    v.canvas.classList.add('stage-canvas');
    relayout();
    sync();
    v.ready.then(() => {
      if (view !== v) return;
      v.canvas.classList.add('on');
      setTimeout(() => {
        if (view === v) poster.classList.add('under');
      }, 650);
    });
  }

  function dropView() {
    if (!view) return;
    const v = view;
    view = null;
    running = false;
    try {
      v.dispose();
    } catch {
      /* a failed renderer must not take the page down */
    }
    poster.classList.remove('under');
  }

  function switchToT1() {
    dropView();
    if (mqReduce.matches || lowData()) return toPoster();
    tier = 1;
    showView(createHero2D(host('T1')));
  }

  function toPoster() {
    dropView();
    tier = 0;
    capShown = -1;
    setCaption(CAPTION_SYNC);
  }

  async function startAnimated() {
    if (view || stopped || mqReduce.matches || lowData()) return;
    if (!timeline) {
      timeline = createTimeline({ devices: deviceCount() });
      clock = createClock();
    }
    const hc = navigator.hardwareConcurrency || 4;
    const mem = navigator.deviceMemory || 8;
    const dpr = window.devicePixelRatio || 1;
    const coarse = !mqFine.matches;
    let t = 2;
    if (lostGL || mem <= 2 || hc <= 2 || (coarse && hc <= 4 && dpr >= 3) || !webgl2Ok()) t = 1;
    if (t === 1) return switchToT1();
    const high = window.innerWidth >= 1440 && mqFine.matches && hc >= 8;
    tier = 2;
    try {
      const m = await import('./hero3d.js');
      if (view || stopped || mqReduce.matches) return;
      const v = await m.mountHero3D(host(high ? 'T2-high' : 'T2'));
      if (!v) throw new Error('no 3D view');
      if (stopped || mqReduce.matches) {
        v.dispose();
        return;
      }
      showView(v);
    } catch {
      if (!view) switchToT1();
    }
  }

  // ---- presses: a click or tap on a screen ----------------------------------------------------
  function press(device) {
    if (!view || !timeline) return;
    if (!timeline.press(device, clock.time)) return;
    if (!shouldRun()) {
      // Stopped: no animation, but the frame still changes, at once.
      clock.skip(1.8);
      clock.pause();
      if (view.renderOnce) view.renderOnce();
      else step(performance.now());
    }
  }

  stageBox.addEventListener('click', (e) => {
    if (!view || e.target.closest('button')) return;
    const i = view.hitTest(e.clientX, e.clientY);
    if (i >= 0) press(i);
  });

  let moveQueued = false, mx = 0, my = 0;
  stageBox.addEventListener(
    'pointermove',
    (e) => {
      mx = e.clientX;
      my = e.clientY;
      if (moveQueued || !view) return;
      moveQueued = true;
      requestAnimationFrame(() => {
        moveQueued = false;
        if (!view) return;
        const r = stageBox.getBoundingClientRect();
        if (mqFine.matches) view.setPointer(((mx - r.left) / r.width) * 2 - 1, ((my - r.top) / r.height) * 2 - 1);
        stageBox.style.cursor = view.hitTest(mx, my) >= 0 ? 'pointer' : '';
        if (timeline) timeline.noteActivity(clock.time);
      });
    },
    { passive: true },
  );
  const activity = () => {
    if (timeline && clock) timeline.noteActivity(clock.time);
  };
  hero.addEventListener('focusin', activity);
  window.addEventListener('scroll', () => heroVisible && activity(), { passive: true });

  // ---- the Stop control (WCAG 2.2.2) ----------------------------------------------------------
  function paintStop() {
    stopBtn.setAttribute('aria-pressed', stopped ? 'true' : 'false');
    stopBtn.setAttribute('aria-label', stopped ? 'Start animation' : 'Stop animation');
    stopBtn.classList.toggle('is-stopped', stopped);
  }
  stopBtn.addEventListener('click', () => {
    stopped = !stopped;
    saveStop(stopped);
    paintStop();
    if (stopped) sync();
    else if (view) sync();
    else startAnimated();
  });

  // ---- visibility, motion preference ------------------------------------------------------------
  new IntersectionObserver(
    (entries) => {
      heroVisible = entries[entries.length - 1].isIntersecting;
      if (heroVisible && started && !view) startAnimated();
      sync();
    },
    { threshold: 0.01 },
  ).observe(hero);
  document.addEventListener('visibilitychange', sync);

  function applyMotionPref() {
    const reduce = mqReduce.matches;
    stopBtn.hidden = reduce || lowData();
    if (reduce) {
      toPoster();
    } else if (started) {
      idle(() => startAnimated());
    }
  }
  mqReduce.addEventListener('change', applyMotionPref);

  paintStop();
  applyMotionPref();
  setCaption(CAPTION_SYNC);

  // Lazy start: after the load event, an idle callback, and only while the hero is on screen.
  loaded.then(() =>
    idle(() => {
      started = true;
      if (heroVisible) startAnimated();
    }),
  );
}
