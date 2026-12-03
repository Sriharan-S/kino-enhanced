// Steps the hero timeline (src/timeline.js) and checks the story's rules (brief 1.2, 3.6 and
// acceptance criterion 24). Run with `npm test`.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTimeline, createFrame, CAPTIONS, BADGE, PLAY, PAUSE, SEEK, TIMING } from '../src/timeline.js';
import { TV, LAPTOP, TABLET, PHONE, SEEK_TO } from '../src/composition.js';

const DT = 1 / 120;
function run(tl, from, to, fn) {
  const f = createFrame();
  for (let t = from; t <= to + 1e-9; t += DT) {
    tl.sample(t, f);
    if (fn) fn(f, t);
  }
  return f;
}

test('only cues travel, always through the badge, and outbound cues land together', () => {
  const tl = createTimeline({ devices: 4 });
  const ends = new Map(); // beat start -> set of outbound end times
  let lastFlights = [];
  run(tl, 0, 30, (f, t) => {
    const now = [];
    for (let j = 0; j < f.flights; j++) {
      // Never device -> device: one end is always the badge.
      assert.ok(f.flightFrom[j] === BADGE || f.flightTo[j] === BADGE, 'a cue skipped the badge');
      assert.notEqual(f.flightFrom[j], f.flightTo[j]);
      now.push(`${f.flightFrom[j]}>${f.flightTo[j]}:${f.flightRaw[j].toFixed(3)}`);
      if (f.flightFrom[j] === BADGE) {
        // Every outbound cue of the same moment has the same progress, whatever its length.
        for (let i = 0; i < f.flights; i++) {
          if (f.flightFrom[i] === BADGE) assert.equal(f.flightRaw[i].toFixed(6), f.flightRaw[j].toFixed(6));
        }
      }
    }
    lastFlights = now;
  });
  assert.ok(Array.isArray(lastFlights));
});

test('the downbeat: films start out of step, and snap onto one frame when the first cues land', () => {
  const tl = createTimeline({ devices: 4 });
  const f = createFrame();
  tl.sample(0.5, f);
  const spread0 = Math.max(...f.media) - Math.min(...f.media);
  assert.ok(spread0 > 4, 'films should disagree before the downbeat');
  assert.equal(CAPTIONS[f.caption], 'Everyone opens their own copy.');
  run(tl, 0.5, TIMING.intro + TIMING.land + TIMING.snap + 0.05);
  tl.sample(TIMING.intro + TIMING.land + TIMING.snap + 0.06, f);
  const spread1 = Math.max(...f.media) - Math.min(...f.media);
  assert.ok(spread1 < 1e-9, `films should agree after the snap, spread ${spread1}`);
  assert.equal(CAPTIONS[f.caption], "Everyone's on the same second.");
});

test('the loop: Leo pauses at 2.0, Maya plays at 4.2, the TV seeks to 1:02:15 at 6.4; every screen changes on the landing frame', () => {
  const tl = createTimeline({ devices: 4 });
  const f = createFrame();
  const L0 = TIMING.loopStart;
  run(tl, 0, L0 + 2.0 + 0.01);
  tl.sample(L0 + 2.0 + 0.02, f);
  assert.equal(f.flightFrom[0], LAPTOP, "the pause starts on Leo's laptop");
  assert.equal(f.flightTo[0], BADGE);
  assert.equal(f.flightGlyph[0], PAUSE);
  assert.equal(CAPTIONS[f.caption], "Everyone's on the same second.", 'a press is not narrated');
  assert.equal(f.paused[TV], 0, 'nothing changes before the cues land');
  run(tl, L0 + 2.03, L0 + 2.0 + TIMING.land - 0.01);
  tl.sample(L0 + 2.0 + TIMING.land - 0.005, f);
  assert.deepEqual([...f.paused], [0, 0, 0, 0]);
  tl.sample(L0 + 2.0 + TIMING.land + 0.001, f);
  assert.deepEqual([...f.paused], [1, 1, 1, 1], 'every film freezes on the same frame');
  const frozen = f.media[0];
  tl.sample(L0 + 3.5, f);
  assert.equal(f.media[0], frozen);
  run(tl, L0 + 3.5, L0 + 4.2 + TIMING.land + 0.01);
  tl.sample(L0 + 4.2 + TIMING.land + 0.02, f);
  assert.deepEqual([...f.paused], [0, 0, 0, 0]);
  run(tl, L0 + 5.3, L0 + 6.4 + TIMING.land + 0.001);
  tl.sample(L0 + 6.4 + TIMING.land + 0.002, f);
  for (let d = 0; d < 4; d++) assert.ok(Math.abs(f.media[d] - SEEK_TO) < 0.01, 'every film cuts to 1:02:15');
  assert.ok(f.flash[0] >= 0, 'the seek crossfades');
  run(tl, L0 + 7.5, L0 + 8.01);
  tl.sample(L0 + 8.02, f);
  assert.equal(CAPTIONS[f.caption], "Everyone's on the same second.");
});

test('below 768 there is no tablet: no cue flies to it and it never changes', () => {
  const tl = createTimeline({ devices: 3 });
  run(tl, 0, 20, (f) => {
    assert.equal(f.active[TABLET], 0);
    for (let j = 0; j < f.flights; j++) {
      assert.notEqual(f.flightTo[j], TABLET);
      assert.notEqual(f.flightFrom[j], TABLET);
    }
  });
});

test('presses: routed through the badge, debounced to 700 ms, then the loop waits 6 s of idle', () => {
  const tl = createTimeline({ devices: 4 });
  const f = createFrame();
  run(tl, 0, 3);
  assert.equal(tl.press(PHONE, 3.0), true);
  assert.equal(tl.press(PHONE, 3.5), false, 'debounced');
  tl.sample(3.1, f);
  assert.equal(f.flightFrom[0], PHONE);
  assert.equal(f.flightTo[0], BADGE);
  assert.equal(CAPTIONS[f.caption], "Everyone's on the same second.", 'a press is not narrated');
  // No auto beat in the 6 s after the press (the loop's 4.4 and 6.6 slots are skipped).
  let autos = 0;
  run(tl, 3.1, 9.0, (fr) => {
    for (let j = 0; j < fr.flights; j++) if (fr.flightFrom[j] !== BADGE && fr.flightFrom[j] !== PHONE && fr.flightRaw[j] < 0.05) autos++;
  });
  assert.equal(autos, 0);
  // The next slot after the hold fires again (10.4 + 2.0 = Leo).
  let leo = false;
  run(tl, 9.0, 13.0, (fr) => {
    for (let j = 0; j < fr.flights; j++) if (fr.flightFrom[j] === LAPTOP) leo = true;
  });
  assert.ok(leo, 'the loop resumes from the next beat');
});

test('rest mode after three idle loops (26.4 s), and activity brings the beats back', () => {
  const tl = createTimeline({ devices: 4 });
  const f = createFrame();
  run(tl, 0, 26.3);
  tl.sample(26.35, f);
  assert.equal(f.resting, 0);
  tl.sample(26.45, f);
  assert.equal(f.resting, 1);
  let beats = 0;
  run(tl, 26.5, 40, (fr) => (beats += fr.flights));
  assert.equal(beats, 0, 'no beats while resting');
  tl.noteActivity(40);
  tl.sample(40.01, f);
  assert.equal(f.resting, 0);
  let back = 0;
  run(tl, 40.02, 50, (fr) => (back += fr.flights));
  assert.ok(back > 0);
});

test('suspended auto beats (scrolled past half the hero) send nothing', () => {
  const tl = createTimeline({ devices: 4 });
  tl.setAuto(false);
  let n = 0;
  run(tl, 0, 12, (f) => (n += f.flights));
  assert.equal(n, 0);
});

test('captions are the story\'s two lines, and none narrates a press', () => {
  assert.deepEqual(CAPTIONS, ['Everyone opens their own copy.', "Everyone's on the same second."]);
  for (const c of CAPTIONS) assert.doesNotMatch(c, /paused|pressed play|jumped/i, c);
  assert.equal(PLAY, 0);
  assert.equal(PAUSE, 1);
  assert.equal(SEEK, 2);
});

test('the caption moves to "same second" on the first landing and never changes after that', () => {
  const tl = createTimeline({ devices: 4 });
  const seen = [];
  let at = -1;
  const presses = [[12.3, PHONE], [15.1, LAPTOP], [31.7, TV]];
  run(tl, 0, 60, (f, t) => {
    if (presses.length && t >= presses[0][0]) assert.equal(tl.press(presses.shift()[1], t), true);
    if (seen[seen.length - 1] !== f.caption) {
      seen.push(f.caption);
      if (seen.length === 2) at = t;
    }
  });
  assert.deepEqual(seen.map((i) => CAPTIONS[i]), ['Everyone opens their own copy.', "Everyone's on the same second."]);
  assert.ok(Math.abs(at - (TIMING.intro + TIMING.land)) < 0.02, `the caption changes on the snap, not at ${at}`);
});

test('a press before the intro lands first and brings the "same second" caption with it', () => {
  const tl = createTimeline({ devices: 3 });
  const f = createFrame();
  run(tl, 0, 0.5);
  assert.equal(tl.press(LAPTOP, 0.5), true);
  tl.sample(0.5 + TIMING.land - 0.01, f);
  assert.equal(CAPTIONS[f.caption], 'Everyone opens their own copy.');
  tl.sample(0.5 + TIMING.land + 0.01, f);
  assert.equal(CAPTIONS[f.caption], "Everyone's on the same second.");
});

test('with the auto loop held from the start and no press, the films stay out of step under the first line', () => {
  const tl = createTimeline({ devices: 4 });
  tl.setAuto(false);
  const f = run(tl, 0, 10);
  assert.equal(CAPTIONS[f.caption], 'Everyone opens their own copy.');
  assert.ok(Math.max(...f.media) - Math.min(...f.media) > 4);
});
