// The flat hero composition, in the poster's own units (a 480 x 360 box).
//
// One source of truth for three things that must line up: the inline SVG poster (T0, generated at
// build time by vite.config.js), the canvas-2D hero (T1) and the badge position the three.js hero
// (T2) fades in over. Pure data and pure functions: nothing here touches the DOM.

export const VIEW_W = 480;
export const VIEW_H = 360;

// Device indices are shared with timeline.js. The order is the landing order of the hero (TV,
// laptop, tablet, phone).
export const TV = 0;
export const LAPTOP = 1;
export const TABLET = 2;
export const PHONE = 3;

export const PEOPLE = ['Living room', 'Leo', 'Ana', 'Maya'];
// Who is on which client: Kino for Windows (a PC on the living-room TV, a Windows tablet) or Kino in
// the browser.
export const LABELS = ['Living room · Windows', 'Leo · browser', 'Ana · Windows', 'Maya · browser'];
// What each person opened: 0 = a file, 1 = a link.
export const SOURCES = [0, 1, 0, 0];

// The badge (the room). The logo is drawn in a 256-unit box; the cookie outline reaches about
// 112 units from the centre (128, 128) and the live dot sits at (206, 50) with r 22, ring r 30.
export const BADGE = { cx: 240, cy: 158, size: 138 };
export const LOGO_DOT = { x: 206, y: 50, r: 22, ring: 30 };

export function badgeBox() {
  const s = BADGE.size;
  return { x: BADGE.cx - s / 2, y: BADGE.cy - s / 2, w: s, h: s, scale: s / 256 };
}

export function dotPoint() {
  const b = badgeBox();
  return { x: b.x + LOGO_DOT.x * b.scale, y: b.y + LOGO_DOT.y * b.scale, r: LOGO_DOT.r * b.scale };
}

// Screens (the film area) in poster units. Bezels, stands and the laptop base are drawn around them.
export const SCREENS = [
  { x: 16, y: 58, w: 148, h: 84, kind: 'tv' },
  { x: 324, y: 190, w: 128, h: 80, kind: 'laptop' },
  { x: 360, y: 44, w: 84, h: 63, kind: 'tablet' },
  { x: 120, y: 214, w: 44, h: 92, kind: 'phone' },
];

// Bezel padding per kind (poster units) and corner radii.
export const BEZEL = {
  tv: { pad: 4, r: 6, sr: 2 },
  laptop: { pad: 4, r: 6, sr: 2 },
  tablet: { pad: 6, r: 10, sr: 4 },
  phone: { pad: 4, r: 10, sr: 7 },
};

export function bezelRect(i) {
  const s = SCREENS[i];
  const b = BEZEL[s.kind];
  return { x: s.x - b.pad, y: s.y - b.pad, w: s.w + 2 * b.pad, h: s.h + 2 * b.pad, r: b.r };
}

// Which devices exist at a given count: 3 below 768 and on landscape phones, 4 otherwise.
export function deviceOn(i, count) {
  return count === 4 || i !== TABLET;
}

// Where a cue leaves or enters a screen: the top centre of its bezel.
export function screenPort(i) {
  const s = SCREENS[i];
  const b = BEZEL[s.kind];
  return { x: s.x + s.w / 2, y: s.y - b.pad };
}

// The made-up film, a pure function of media time (seconds). It returns plain numbers that both
// the poster generator and the canvas views read. `out` is reused, so nothing is allocated.
export const RUNTIME = 7800; // 2:10:00
export const FILM = {
  skyTop: '#502EA2',
  skyHorizon: '#D86B75',
  sun: '#FFB2B7',
  back: '#A53082', // #7C008D at 55% over the horizon sky #D86B75
  middle: '#2B292F',
  front: '#141218',
  track: 'rgba(230,225,233,0.12)',
  fill: '#CFBDFF',
};

export function filmState(t, out) {
  const o = out || {};
  // The sun sets over a 90 s period of media time, then rises again.
  const sunP = ((t % 90) + 90) % 90 / 90;
  o.sunY = 0.18 + 0.5 * sunP; // fraction of the picture height (horizon at about 0.6)
  o.sunX = 0.68;
  o.back = t * 0.02;
  o.middle = t * 0.05;
  o.front = t * 0.11;
  o.progress = Math.min(1, Math.max(0, t / RUNTIME));
  return o;
}

// Hill silhouettes: sums of sines, height as a fraction of the picture (0 = top). `u` is the
// horizontal position in picture widths, `s` is the scroll offset in the same unit.
export function hillBack(u, s) {
  const x = u + s;
  return 0.56 - 0.07 * Math.sin(x * 5.1 + 0.6) - 0.035 * Math.sin(x * 11.3 + 1.7);
}
export function hillMiddle(u, s) {
  const x = u + s;
  return 0.68 - 0.06 * Math.sin(x * 7.3 + 2.1) - 0.03 * Math.sin(x * 15.7 + 0.4);
}
export function hillFront(u, s) {
  const x = u + s;
  return 0.8 - 0.05 * Math.sin(x * 9.1 + 4.2) - 0.025 * Math.sin(x * 21.1 + 1.3);
}

export function timecode(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h + ':' + String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

export const SEEK_TO = 3735; // 1:02:15
