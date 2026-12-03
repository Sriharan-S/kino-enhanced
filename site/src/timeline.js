// The hero timeline (brief 3.6, "Hero timeline"). A pure module: it knows nothing about rendering,
// the DOM or the clock. Given a time in seconds since the first rendered frame and the interaction
// state (presses, activity, whether the auto loop may run), sample() fills a reusable frame object
// with plain numbers that every tier reads: the SVG poster (T0) only needs the captions, the
// canvas-2D view (T1) and the three.js view (T2) draw the rest.
//
// Rules it guarantees (brief 1.2): only cues travel; a cue goes screen -> badge -> every other
// screen; every outbound cue of a beat takes the same 0.54 s, so they all land at the same instant;
// films are a function of media time, and the state change (pause, play, seek) happens on every
// screen on the frame the cues land.
//
// Time must only move forward between sample() calls (the shared clock guarantees it).

import { inOutCubic, inCubic, outCubic, ease, decel } from './ease.js';
import { TV, LAPTOP, TABLET, PHONE, SEEK_TO } from './composition.js';

export const DEVICES = 4;
export const PLAY = 0;
export const PAUSE = 1;
export const SEEK = 2;
/** A flight endpoint that is the badge (the room), not a device. */
export const BADGE = -1;

/** Every timing of the story, in seconds. */
export const TIMING = {
  enter: 0.63, // each device lands over this long...
  enterStagger: 0.09, // ...staggered in the order TV, laptop, tablet, phone (0.00-0.90 s)
  intro: 1.1, // Maya's first play
  press: 0.18, // the press ripple on the sending screen
  inbound: 0.28, // screen -> badge
  beat: 0.28, // the Beat starts when the inbound cue arrives
  outboundAt: 0.46, // the badge sends the cues out
  outbound: 0.54, // badge -> every other screen, the same time for every path
  land: 1.0, // = outboundAt + outbound: the state changes on every screen
  dotIn: 0.16, // dot 1 -> 0.8, ease-in
  dotUp: 0.2, // 0.8 -> 1.35, ease-out
  dotSettle: 0.24, // 1.35 -> 1, --ease
  ring: 0.9, // the Beat ring, --ease-decel
  snap: 0.28, // the first landing pulls every offset to 0
  ripple: 0.6, // arrival ripples
  glyph: 0.7, // the glyph pop on every screen
  flash: 0.16, // the seek crossfade
  label: 1.2, // below 768 only the presser's label shows, for this long
  loopStart: 2.4,
  loop: 8.0,
  loopBeats: [2.0, 4.2, 6.4],
  idleResume: 6, // after a press, the auto loop waits this long
  debounce: 0.7,
  restLoops: 3, // rest mode after this many idle loops (26.4 s from the start)
  life: 1.9, // after this, a beat has no visible effect left
};

/** The films start out of step by these offsets (s): TV, laptop, tablet, phone. */
export const START_OFFSETS = [-3.2, 1.7, 0.6, -1.1];
export const START_MEDIA = 2467; // 0:41:07

/**
 * Caption strings: the story's two lines, and nothing that narrates a single press. The films start
 * out of step under "Everyone opens their own copy."; the caption becomes "Everyone's on the same
 * second." when the first cues land and the films snap onto one frame, and stays there. The plays,
 * pauses and seeks after that are shown on the screens, not written out.
 */
export const CAPTIONS = ['Everyone opens their own copy.', "Everyone's on the same second."];
export const CAPTION_OPEN = 0;
export const CAPTION_SYNC = 1;

const MAX_BEATS = 6;
const MAX_FLIGHTS = 16;

/** One reusable frame. Every field is a number or a typed array; nothing is allocated per frame. */
export function createFrame() {
  return {
    t: 0,
    media: new Float64Array(DEVICES), // media time per device (s)
    offset: new Float64Array(DEVICES), // that device's offset from the room (s)
    paused: new Uint8Array(DEVICES),
    active: new Uint8Array(DEVICES), // 1 when the device is in the scene (the tablet only from 768)
    enter: new Float32Array(DEVICES), // landing progress, eased, 0..1
    press: new Float32Array(DEVICES), // press ripple 0..1, -1 when none
    ripple: new Float32Array(DEVICES), // arrival ripple 0..1, -1 when none
    glyph: new Int8Array(DEVICES), // glyph popping on the screen: -1, PLAY, PAUSE or SEEK
    glyphT: new Float32Array(DEVICES), // 0..1 over TIMING.glyph
    flash: new Float32Array(DEVICES), // seek crossfade 0..1, -1 when none
    flashFrom: new Float64Array(DEVICES), // media time shown before the seek
    label: new Float32Array(DEVICES), // presser label 0..1 over TIMING.label, -1 when none
    flights: 0, // number of cues in the air
    flightFrom: new Int8Array(MAX_FLIGHTS), // device index or BADGE
    flightTo: new Int8Array(MAX_FLIGHTS),
    flightP: new Float32Array(MAX_FLIGHTS), // eased progress along the path, 0..1
    flightRaw: new Float32Array(MAX_FLIGHTS), // linear progress, for trails
    flightGlyph: new Int8Array(MAX_FLIGHTS), // PLAY, PAUSE or SEEK (a seek carries the timecode)
    dotScale: 1, // the badge's live dot
    ring: -1, // Beat ring progress 0..1, -1 when none
    ringRadius: 0, // in badge radii (0 -> 2, which is 3.2 units for a 1.6-unit badge)
    ringAlpha: 0,
    glow: 0.5, // dot glow intensity 0.5 -> 0.9 on a Beat
    caption: CAPTION_OPEN, // index into CAPTIONS
    resting: 0, // 1 in rest mode: no beats, render at 30 fps
    roomPaused: 0,
    seekTo: SEEK_TO,
    scroll: 0, // filled by the host, not the timeline: hero scroll progress p (3.6)
  };
}

function loopBoundaryAtOrAfter(x) {
  const { loopStart, loop } = TIMING;
  if (x <= loopStart) return loopStart;
  return loopStart + loop * Math.ceil((x - loopStart) / loop - 1e-9);
}

/** The time of auto slot n: 0 is the intro play, then three beats per loop. */
function slotTime(n) {
  if (n === 0) return TIMING.intro;
  const k = Math.floor((n - 1) / 3);
  return TIMING.loopStart + TIMING.loop * k + TIMING.loopBeats[(n - 1) % 3];
}
const SLOT_SRC = [LAPTOP, PHONE, TV];
const SLOT_KIND = [PAUSE, PLAY, SEEK];

export function createTimeline(options = {}) {
  const active = new Uint8Array(DEVICES);
  const setDevices = (count) => {
    for (let d = 0; d < DEVICES; d++) active[d] = count === 4 || d !== TABLET ? 1 : 0;
  };
  setDevices(options.devices === 3 ? 3 : 4);

  // Beats, oldest first. A fixed pool; nothing is allocated after start.
  const pool = [];
  for (let i = 0; i < MAX_BEATS; i++) pool.push({ t: 0, src: 0, kind: 0, folded: false, from: 0 });
  const beats = [];

  let roomT0 = 0; // the committed room state: media m0 at time t0, paused or playing
  let roomM0 = options.media ?? START_MEDIA;
  let roomPaused = false;
  let targetPaused = false;
  let snapAt = -1; // time of the first landing (offsets go to 0 from there)
  let nextSlot = 0;
  let autoOn = true;
  let autoFrom = 0;
  let lastPress = -1e9;
  let lastActivity = 0;
  let restAt = loopBoundaryAtOrAfter(TIMING.loop * TIMING.restLoops);

  const roomMedia = (t) => (roomPaused ? roomM0 : roomM0 + (t - roomT0));

  function addBeat(t, src, kind) {
    if (beats.length >= MAX_BEATS) {
      // Drop the oldest beat whose effects are over; never drop one still in flight.
      const old = beats[0];
      if (!old.folded) return false;
      beats.shift();
      pool.push(old);
    }
    const b = pool.pop();
    b.t = t;
    b.src = src;
    b.kind = kind;
    b.folded = false;
    b.from = 0;
    beats.push(b);
    if (kind === PAUSE) targetPaused = true;
    else if (kind === PLAY) targetPaused = false;
    return true;
  }

  function fold(b, t) {
    // The cues land: the room state changes, on every screen at once.
    const L = b.t + TIMING.land;
    const m = roomMedia(L);
    b.from = m;
    if (b.kind === PAUSE) {
      roomT0 = L; roomM0 = m; roomPaused = true;
    } else if (b.kind === PLAY) {
      roomT0 = L; roomM0 = m; roomPaused = false;
    } else {
      roomT0 = L; roomM0 = SEEK_TO;
    }
    if (snapAt < 0) snapAt = L;
    b.folded = true;
  }

  function sample(t, out) {
    const f = out;
    f.t = t;

    // Auto beats. Slots that pass while the loop is held, resting or suspended are skipped.
    while (slotTime(nextSlot) <= t) {
      const s = slotTime(nextSlot);
      const j = (nextSlot - 1) % 3;
      if (autoOn && s >= autoFrom && s < restAt) {
        if (nextSlot === 0) addBeat(s, PHONE, PLAY);
        else {
          let kind = SLOT_KIND[j];
          // Keep the story truthful after a person changed the state: a pause on a paused room
          // becomes a play, and the other way round.
          if (kind === PAUSE && targetPaused) kind = PLAY;
          else if (kind === PLAY && !targetPaused) kind = PAUSE;
          addBeat(s, SLOT_SRC[j], kind);
        }
      }
      nextSlot++;
    }

    // Land the beats whose cues have arrived, in order.
    for (let i = 0; i < beats.length; i++) {
      const b = beats[i];
      if (!b.folded && b.t + TIMING.land <= t) fold(b, t);
    }
    // Retire beats with nothing left to show.
    while (beats.length && beats[0].folded && t - beats[0].t > TIMING.life) pool.push(beats.shift());

    // Media time per device.
    const m = roomMedia(t);
    let k = 1;
    if (snapAt >= 0) k = 1 - ease(Math.min(1, (t - snapAt) / TIMING.snap));
    for (let d = 0; d < DEVICES; d++) {
      f.active[d] = active[d];
      const off = START_OFFSETS[d] * k;
      f.offset[d] = off;
      f.media[d] = m + off;
      f.paused[d] = roomPaused ? 1 : 0;
      f.enter[d] = ease(Math.min(1, Math.max(0, (t - TIMING.enterStagger * d) / TIMING.enter)));
      f.press[d] = -1;
      f.ripple[d] = -1;
      f.glyph[d] = -1;
      f.glyphT[d] = 0;
      f.flash[d] = -1;
      f.flashFrom[d] = 0;
      f.label[d] = -1;
    }

    // Beat effects, newest last so the newest wins where they overlap.
    let n = 0;
    f.dotScale = 1;
    f.ring = -1;
    f.ringRadius = 0;
    f.ringAlpha = 0;
    f.glow = 0.5;
    for (let i = 0; i < beats.length; i++) {
      const b = beats[i];
      const tau = t - b.t;
      if (tau < 0) continue;
      if (tau < TIMING.press) f.press[b.src] = tau / TIMING.press;
      if (tau < TIMING.label) f.label[b.src] = tau / TIMING.label;
      if (tau < TIMING.inbound && n < MAX_FLIGHTS) {
        const p = tau / TIMING.inbound;
        f.flightFrom[n] = b.src;
        f.flightTo[n] = BADGE;
        f.flightRaw[n] = p;
        f.flightP[n] = inOutCubic(p);
        f.flightGlyph[n] = b.kind;
        n++;
      }
      const tb = tau - TIMING.beat;
      if (tb >= 0) {
        const d1 = TIMING.dotIn, d2 = TIMING.dotUp, d3 = TIMING.dotSettle;
        if (tb < d1) f.dotScale = 1 - 0.2 * inCubic(tb / d1);
        else if (tb < d1 + d2) f.dotScale = 0.8 + 0.55 * outCubic((tb - d1) / d2);
        else if (tb < d1 + d2 + d3) f.dotScale = 1.35 - 0.35 * ease((tb - d1 - d2) / d3);
        const beatLen = d1 + d2 + d3;
        if (tb < beatLen) f.glow = 0.5 + 0.4 * Math.sin(Math.PI * (tb / beatLen));
        if (tb < TIMING.ring) {
          const r = tb / TIMING.ring;
          f.ring = r;
          f.ringRadius = 2 * decel(r);
          f.ringAlpha = 0.85 * (1 - r);
        }
      }
      const to = tau - TIMING.outboundAt;
      if (to >= 0 && to < TIMING.outbound) {
        const p = to / TIMING.outbound;
        const e = inOutCubic(p);
        for (let d = 0; d < DEVICES; d++) {
          if (!active[d] || d === b.src || n >= MAX_FLIGHTS) continue;
          f.flightFrom[n] = BADGE;
          f.flightTo[n] = d;
          f.flightRaw[n] = p;
          f.flightP[n] = e;
          f.flightGlyph[n] = b.kind;
          n++;
        }
      }
      const tl = tau - TIMING.land;
      if (tl >= 0) {
        for (let d = 0; d < DEVICES; d++) {
          if (!active[d]) continue;
          if (tl < TIMING.ripple) f.ripple[d] = tl / TIMING.ripple;
          if (tl < TIMING.glyph) {
            f.glyph[d] = b.kind;
            f.glyphT[d] = tl / TIMING.glyph;
          }
          if (b.kind === SEEK && tl < TIMING.flash) {
            f.flash[d] = tl / TIMING.flash;
            f.flashFrom[d] = b.from + f.offset[d];
          }
        }
      }
    }
    f.flights = n;
    // Out of step until the first cues land (the snap), on the same second from then on.
    f.caption = snapAt >= 0 ? CAPTION_SYNC : CAPTION_OPEN;
    f.resting = t >= restAt ? 1 : 0;
    f.roomPaused = roomPaused ? 1 : 0;
    return f;
  }

  return {
    sample,
    /** A person presses play or pause on their screen (a tap or a click on it). */
    press(device, t) {
      if (device < 0 || device >= DEVICES || !active[device]) return false;
      if (t - lastPress < TIMING.debounce) return false;
      if (!addBeat(t, device, targetPaused ? PLAY : PAUSE)) return false;
      lastPress = t;
      autoFrom = t + TIMING.idleResume;
      lastActivity = t;
      restAt = loopBoundaryAtOrAfter(autoFrom + TIMING.loop * TIMING.restLoops);
      return true;
    },
    /** Pointer, scroll or focus in the hero: leaves rest mode and restarts the idle count. */
    noteActivity(t) {
      if (t - lastActivity < 0.25) return;
      lastActivity = t;
      const next = loopBoundaryAtOrAfter(Math.max(t, autoFrom) + TIMING.loop * TIMING.restLoops);
      if (next > restAt) restAt = next;
    },
    /** The host suspends the auto beats while the hero is scrolled more than halfway away. */
    setAuto(on) {
      autoOn = !!on;
    },
    setDevices,
    get targetPaused() {
      return targetPaused;
    },
  };
}
