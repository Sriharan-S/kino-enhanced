/**
 * T2: the three.js hero (brief 3.6). The landing page (src/hero.js) owns the tier choice, the shared
 * timeline and clock, the caption, the Stop control and the scroll fade; this view
 * only draws what the timeline says, in 3D.
 *
 * Contract with hero.js (kept from the stub):
 *
 *   export async function mountHero3D(host): Promise<View>
 *
 * Rejects when the scene cannot run; hero.js then shows T1 (canvas 2D) from the same timeline.
 *
 * host: stage (the .stage-fx layer; the canvas goes here, aria-hidden, class "stage-canvas"),
 *   mode() ('box' | 'backdrop'), devices (3 | 4, getter), quality ('T2' | 'T2-high'),
 *   pointer ('fine' | 'coarse'), poster() (where the SVG poster draws its 480 x 360 composition,
 *   in CSS px of the stage), composition (./composition.js), timeline, frame (the shared frame
 *   object), step(nowMs) (once per rendered frame, first thing: ticks the clock, samples the
 *   timeline, returns the frame), pixelRatio(cssW, cssH) (the 3.9 rule), idle() (a promise for the
 *   next idle slice), fallback(reason) ('contextlost' | 'guard': hero.js disposes this view and
 *   switches to T1 with the same timeline).
 *
 * View: canvas, ready (resolves after compileAsync and the first frame; hero.js then fades the
 *   canvas in over the poster), start(), stop(), setRest(on), setPointer(px, py), hitTest(x, y),
 *   layout({mode, devices, width, height}), renderOnce(), dispose().
 *
 * What is in the scene (3.6 "Objects and materials"): no lights at all, matcaps and unlit materials
 * carry the light. The badge is the logo's 9-lobed outline r(θ) = 104 + 7.8·cos 9θ extruded, with
 * the play triangle as a true hole and the ring around the live dot cut out of the outline. The four
 * screens are one instanced draw of the FILM shader, whose picture is a pure function of media
 * time (per-screen values ride on instance attributes); the four bezels are one merged draw with a
 * matcap shader that picks each device's matrix. Cues fly on quadratic curves lifted toward the
 * camera; the timeline gives every outbound cue the same 0.54 s, so they land together. A frame is
 * 8 or 9 draw calls (10 with cues, ripples and the Beat ring in the air), about 7.3k triangles and
 * 5 textures (two matcaps, the label atlas, the glow and the shadow).
 *
 * Startup is split across idle slices (3.9): (1) matcaps and the label atlas, (2) geometry,
 * (3) compileAsync and texture uploads, (4) the first frame, which resolves `ready`.
 *
 * Also here: the runtime guard (p90 of rAF deltas over a rolling 2 s window, from 2 s after the
 * entrance; above 20 ms it lowers the pixel ratio by 0.25 down to the floor, then drops dust, grain
 * and glow, then asks for T1), the 60 fps cap (30 at rest), the scroll dolly toward the play hole,
 * parking the loop at p >= 1, and context-loss fallback (never retried).
 */

import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, InstancedMesh, Points,
  BufferGeometry, BufferAttribute, InstancedBufferAttribute, PlaneGeometry, CylinderGeometry, ExtrudeGeometry,
  Shape, Path, Vector2, Vector3, Matrix4, QuadraticBezierCurve3,
  MeshMatcapMaterial, MeshBasicMaterial, ShaderMaterial, CanvasTexture,
  SRGBColorSpace, NoColorSpace, AdditiveBlending, CustomBlending, OneFactor, OneMinusSrcAlphaFactor,
} from 'three';
import { BADGE as ROOM, SEEK } from './timeline.js';
import { ease } from './ease.js';
import { drawGlyph, drawSource, roundRect, FONT } from './canvas.js';

// ---- units --------------------------------------------------------------------------------------

const S = 1.6 / 104; // logo units (the 256 box of docs/branding/kino-logo.svg) -> scene units
const FRONT = 0.16; // the badge's front face (depth 0.22 plus 0.05 bevel, centred on z 0)
const DOT_X = 78 * S, DOT_Y = 78 * S, DOT_R = 0.34; // the live dot at (206, 50)
const HOLE_X = 4 * S; // the play hole's centroid (132, 128) is 4 logo units right of the centre
const ENTRANCE = 0.9; // devices land over 0.00-0.90 s
const DOLLY = 1 - 9 / 14; // the camera goes from z 14 to z 9 as p goes 0 -> 1
const MARGIN = 0.06;
const TAU = Math.PI * 2;

// Devices: outer bezel size, bezel border (x, y), corner radius, screen corner radius.
const KIT = [
  { w: 2.6, h: 1.46, px: 0.06, py: 0.06, r: 0.07, sr: 0.025 }, // TV
  { w: 2.1, h: 1.32, px: 0.07, py: 0.07, r: 0.07, sr: 0.025 }, // laptop
  { w: 1.5, h: 1.1, px: 0.08, py: 0.08, r: 0.11, sr: 0.04 }, // tablet
  { w: 0.62, h: 1.3, px: 0.04, py: 0.075, r: 0.11, sr: 0.07 }, // phone
];
const BEZEL_DEPTH = 0.05, BEZEL_BEVEL = 0.012;
const DEV_FRONT = BEZEL_DEPTH + BEZEL_BEVEL;

// Layouts (3.6 "Units and layouts"): [x, y, z, rotY, rotZ, scale] per device (TV, laptop, tablet,
// phone), tuned by eye from the brief's starting points. Medium is wide with x * 0.8 and y * 1.15.
const WIDE = {
  badge: [0, 0, 0],
  dev: [
    [-3.6, 0.9, -1.2, 0.28, 0, 1],
    [3.4, -0.6, -0.4, -0.32, 0, 1],
    [2.55, 1.75, -2.0, -0.2, 0, 1],
    [-2.2, -1.6, 0.9, 0.18, -0.06, 1],
  ],
};
// Below 768 (three devices, a 4:3-ish box): the TV goes up and the laptop down so the three sit
// closer to the badge than in the four-device layout without touching it, and the group fills a
// box that is taller than the wide layout.
const MEDIUM3 = {
  badge: [0.1, 0.2, 0],
  dev: [
    [-2.75, 1.65, -1.2, 0.28, 0, 1],
    [2.05, -1.75, -0.4, -0.3, 0, 1],
    null,
    [-1.55, -1.85, 0.9, 0.18, -0.06, 1.05],
  ],
};
const PORTRAIT = {
  badge: [0, 1.3, 0],
  dev: [
    [-1.6, -1.1, -1.2, 0.22, 0, 0.75],
    [1.6, -1.3, -0.4, -0.24, 0, 0.75],
    null,
    [-0.1, -2.5, 0.9, 0.05, 0, 0.9],
  ],
};

// The label atlas (1024 x 512): RGB masks on black, so filtering never meets premultiplied alpha.
// R carries ink (text, glyphs), G carries a backing shape (the seek capsule, the glyph discs).
const AW = 1024, AH = 512;
const ROW = 64, LABEL_FONT = 40; // four name rows at y 0, 64, 128, 192
const CAP_Y = 256; // the "1:02:15" capsule row
const CELL_Y = 320, CELL = 128, CELL_R = 60; // three glyph cells: play, pause, seek

const hex = (h) => {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const vec3 = (h) => 'vec3(' + hex(h).map((v) => v.toFixed(4)).join(',') + ')';

// ---- the badge outline ------------------------------------------------------------------------

/** The cookie (r = 104 + 7.8 cos 9θ about (128, 128), θ clockwise from 12 o'clock, 180 samples),
 * minus the ring around the dot (a circle of r 30 at (206, 50), which crosses the outline), with the
 * play triangle as a hole. Points in logo units are mapped to scene units with y up. */
function badgeShape() {
  const CX = 128, CY = 128, RX = 206, RY = 50, RR = 30, N = 180;
  const at = (th) => {
    const r = 104 + 7.8 * Math.cos(9 * th);
    return [CX + r * Math.sin(th), CY - r * Math.cos(th)];
  };
  const inside = (th) => {
    const [x, y] = at(th);
    return Math.hypot(x - RX, y - RY) < RR;
  };
  const cross = (a, b) => {
    // bisection for the outline/ring crossing between angles a and b (inside(a) != inside(b))
    const ia = inside(a);
    for (let i = 0; i < 30; i++) {
      const m = (a + b) / 2;
      if (inside(m) === ia) a = m;
      else b = m;
    }
    return (a + b) / 2;
  };
  const toV = (x, y) => new Vector2((x - CX) * S, -(y - CY) * S);
  const pts = [];
  let entry = null;
  for (let i = 0; i < N; i++) {
    const t0 = (i / N) * TAU, t1 = ((i + 1) / N) * TAU;
    const in0 = inside(t0), in1 = inside(t1);
    if (!in0) pts.push(toV(...at(t0)));
    if (!in0 && in1) {
      entry = at(cross(t0, t1));
      pts.push(toV(...entry));
    } else if (in0 && !in1 && entry) {
      const exit = at(cross(t0, t1));
      // The arc of the ring that runs inside the cookie (through the side facing the centre).
      let a0 = Math.atan2(entry[1] - RY, entry[0] - RX);
      let a1 = Math.atan2(exit[1] - RY, exit[0] - RX);
      const mid = Math.atan2(CY - RY, CX - RX);
      let d = a1 - a0;
      while (d <= -Math.PI) d += TAU;
      while (d > Math.PI) d -= TAU;
      let m = mid - a0;
      while (m <= -Math.PI) m += TAU;
      while (m > Math.PI) m -= TAU;
      const through = d > 0 ? m > 0 && m < d : m < 0 && m > d;
      if (!through) d = d > 0 ? d - TAU : d + TAU;
      const steps = 20;
      for (let k = 1; k < steps; k++) {
        const a = a0 + (d * k) / steps;
        pts.push(toV(RX + RR * Math.cos(a), RY + RR * Math.sin(a)));
      }
      pts.push(toV(...exit));
      entry = null;
    }
  }
  const shape = new Shape(pts);
  // The rounded play triangle: KINO_PLAY's three 14-unit corner arcs, joined by straight edges.
  const corners = [
    [117.13, 153.75, Math.PI, Math.PI / 3],
    [161.74, 128, Math.PI / 3, -Math.PI / 3],
    [117.13, 102.25, -Math.PI / 3, -Math.PI],
  ];
  const hole = [];
  for (const [cx, cy, a0, a1] of corners) {
    for (let k = 0; k <= 6; k++) {
      const a = a0 + ((a1 - a0) * k) / 6;
      hole.push(toV(cx + 14 * Math.cos(a), cy + 14 * Math.sin(a)));
    }
  }
  shape.holes.push(new Path(hole));
  return shape;
}

/** Merges non-indexed geometries into one indexed geometry with shared vertices and smooth normals
 * (matcaps only need normals). The sources are disposed. */
function weld(geos) {
  const map = new Map();
  const pos = [];
  let n = 0;
  for (const g of geos) n += g.getAttribute('position').count;
  const index = new Uint32Array(n);
  let i = 0;
  for (const g of geos) {
    const src = g.getAttribute('position').array;
    for (let j = 0; j < src.length; j += 3, i++) {
      const x = src[j], y = src[j + 1], z = src[j + 2];
      const key = Math.round(x * 1e5) + ',' + Math.round(y * 1e5) + ',' + Math.round(z * 1e5);
      let v = map.get(key);
      if (v === undefined) {
        v = pos.length / 3;
        map.set(key, v);
        pos.push(x, y, z);
      }
      index[i] = v;
    }
    g.dispose();
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  out.setIndex(new BufferAttribute(index, 1));
  out.computeVertexNormals();
  out.computeBoundingBox();
  return out;
}

/** The four bezels as one indexed geometry; aDev says which device each vertex belongs to. */
function mergeDevices(geos) {
  let nv = 0, ni = 0;
  for (const g of geos) {
    nv += g.getAttribute('position').count;
    ni += g.index.count;
  }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), dv = new Float32Array(nv), idx = new Uint32Array(ni);
  let vo = 0, io = 0;
  geos.forEach((g, k) => {
    const p = g.getAttribute('position'), ix = g.index.array;
    pos.set(p.array, vo * 3);
    nor.set(g.getAttribute('normal').array, vo * 3);
    dv.fill(k, vo, vo + p.count);
    for (let i = 0; i < ix.length; i++) idx[io + i] = ix[i] + vo;
    vo += p.count;
    io += ix.length;
    g.dispose();
  });
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(pos, 3));
  out.setAttribute('normal', new BufferAttribute(nor, 3));
  out.setAttribute('aDev', new BufferAttribute(dv, 1));
  out.setIndex(new BufferAttribute(idx, 1));
  return out;
}

function roundShape(w, h, r) {
  const s = new Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - r);
  s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + h);
  s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r);
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

const slab = (shape, depth, bevel) =>
  new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 2,
    curveSegments: 6,
  });

/** A device bezel, with the TV stand or the laptop base merged in. Origin: the centre of the bezel;
 * the front face is at z DEV_FRONT. */
function bezelGeometry(d) {
  const k = KIT[d];
  const parts = [slab(roundShape(k.w, k.h, k.r), BEZEL_DEPTH, BEZEL_BEVEL)];
  if (d === 0) {
    const neck = slab(roundShape(0.16, 0.22, 0.02), 0.04, 0.008);
    neck.translate(0, -k.h / 2 - 0.09, 0.0);
    const foot = slab(roundShape(0.95, 0.4, 0.06), 0.035, 0.008);
    foot.rotateX(-Math.PI / 2);
    foot.translate(0, -k.h / 2 - 0.2 - 0.035, 0.03);
    parts.push(neck, foot);
  } else if (d === 1) {
    // A wedge: thick at the hinge, thin at the front, lying flat in front of the lid.
    const prof = new Shape([new Vector2(0, 0), new Vector2(1.25, 0), new Vector2(1.25, 0.022), new Vector2(0, 0.06)]);
    const base = new ExtrudeGeometry(prof, {
      depth: 2.36, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelOffset: -0.008, bevelSegments: 1,
    });
    base.rotateY(-Math.PI / 2);
    base.translate(1.18, -k.h / 2 - 0.06, -0.02);
    parts.push(base);
  }
  for (const p of parts) {
    p.deleteAttribute('uv');
    p.deleteAttribute('normal');
  }
  return weld(parts);
}

// ---- textures, painted once on 2D canvases --------------------------------------------------------

function canvas2d(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

/** A matcap: a radial base gradient lit from the upper left, plus coloured rims masked to a side. */
function matcap(stops, light, rims) {
  const N = 256;
  const [c, g] = canvas2d(N, N);
  const grad = g.createRadialGradient(light[0] * N, light[1] * N, 0, light[0] * N, light[1] * N, light[2] * N);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, N, N);
  for (const rim of rims) {
    const [rc, rg] = canvas2d(N, N);
    const ring = rg.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
    ring.addColorStop(0, 'rgba(0,0,0,0)');
    ring.addColorStop(rim.from, 'rgba(0,0,0,0)');
    ring.addColorStop(0.97, rim.color);
    ring.addColorStop(1, rim.color);
    rg.fillStyle = ring;
    rg.fillRect(0, 0, N, N);
    if (rim.side) {
      // Keep the rim on one side: a linear mask from transparent to opaque.
      const [x0, y0, x1, y1] = rim.side;
      const m = rg.createLinearGradient(x0 * N, y0 * N, x1 * N, y1 * N);
      m.addColorStop(0, 'rgba(0,0,0,0)');
      m.addColorStop(0.5, 'rgba(0,0,0,0.15)');
      m.addColorStop(1, 'rgba(0,0,0,1)');
      rg.globalCompositeOperation = 'destination-in';
      rg.fillStyle = m;
      rg.fillRect(0, 0, N, N);
    }
    g.globalAlpha = rim.alpha;
    g.drawImage(rc, 0, 0);
    g.globalAlpha = 1;
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** A radial falloff on black (RGB = intensity): the glow and the shadow. */
function radial(size, falloff) {
  const [c, g] = canvas2d(size, size);
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  for (const [o, a] of falloff) grad.addColorStop(o, `rgba(255,255,255,${a})`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return new CanvasTexture(c);
}

/** The label atlas: the four names with their file or link glyph, the seek capsule, three glyph
 * cells. Returns the texture and the uv rects (u0, vTop, u1, vBottom; flipY is on). */
function atlas(C) {
  const [c, g] = canvas2d(AW, AH);
  g.fillStyle = '#000';
  g.fillRect(0, 0, AW, AH);
  const RED = 'rgb(255,0,0)', GREEN = 'rgb(0,255,0)';
  const rect = (x, y, w, h) => [x / AW, 1 - y / AH, (x + w) / AW, 1 - (y + h) / AH];
  const labels = [];
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  for (let i = 0; i < 4; i++) {
    const y = i * ROW;
    g.globalCompositeOperation = 'source-over';
    drawSource(g, C.SOURCES[i], 30, y + ROW / 2, 34, RED, '#000');
    g.font = '600 ' + LABEL_FONT + 'px ' + FONT;
    g.fillStyle = RED;
    g.fillText(C.LABELS[i], 58, y + ROW / 2 + 1);
    const w = Math.ceil(58 + g.measureText(C.LABELS[i]).width + 10);
    labels.push({ uv: rect(0.5, y + 0.5, w - 1, ROW - 1), aspect: w / ROW });
  }
  // The seek capsule: a cue-coloured pill (G) with the timecode in on-cue ink (R).
  const code = C.timecode(C.SEEK_TO);
  g.font = '600 34px ' + FONT;
  const tw = g.measureText(code).width;
  const cw = Math.ceil(tw + 44), ch = 52, cy = CAP_Y + (ROW - ch) / 2;
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = GREEN;
  roundRect(g, 2, cy, cw, ch, ch / 2);
  g.fill();
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = RED;
  g.textAlign = 'center';
  g.fillText(code, 2 + cw / 2, cy + ch / 2 + 1);
  const capsule = { uv: rect(1, cy - 1, cw + 2, ch + 2), aspect: (cw + 2) / (ch + 2) };
  // Glyph cells: a disc (G) with the glyph (R), the same proportions as T1's glyph pop.
  const gr = CELL_R / 1.35;
  for (let k = 0; k < 3; k++) {
    const x = k * CELL + CELL / 2, y = CELL_Y + CELL / 2;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = GREEN;
    g.beginPath();
    g.arc(x, y, CELL_R, 0, TAU);
    g.fill();
    g.globalCompositeOperation = 'lighter';
    drawGlyph(g, k, x + (k === 0 ? gr * 0.12 : 0), y, gr * 0.62, RED);
  }
  g.globalCompositeOperation = 'source-over';
  const cells = [0, 1, 2].map((k) => rect(k * CELL, CELL_Y, CELL, CELL));
  return { texture: new CanvasTexture(c), labels, capsule, cells };
}

// ---- shaders ---------------------------------------------------------------------------------

function filmShader(F) {
  // The "sunset drive" (3.6, item 5). Must match composition.js filmState() and the hill functions,
  // which T0 and T1 draw: same colours, same sines, same scroll rates per second of media time.
  return /* glsl */ `
uniform float uMedia;
uniform float uGrain;
uniform sampler2D uAtlas;
varying vec2 vUv;
varying vec4 vA; // offset, paused, glyph (-1 none), glyph progress
varying vec4 vB; // seek crossfade (-1 none), media time before the seek, hover, press (-1 none)
varying vec4 vC; // fade, aspect (w / h), corner radius (in screen heights)
#define uOffset vA.x
#define uPaused vA.y
#define uGlyph vA.z
#define uGlyphT vA.w
#define uFlash vB.xy
#define uRim vB.zw
#define uFade vC.x
#define uAspect vC.y
#define uCorner vC.z
const float PIC = 1.7777778;
const vec3 SKY_TOP = ${vec3(F.skyTop)};
const vec3 SKY_HOR = ${vec3(F.skyHorizon)};
const vec3 SUN = ${vec3(F.sun)};
const vec3 BACK = ${vec3(F.back)};
const vec3 MID = ${vec3(F.middle)};
const vec3 FRONT = ${vec3(F.front)};
const vec3 FILL = ${vec3(F.fill)};
const vec3 INK = ${vec3('#E6E1E9')};
const vec3 GROUND = ${vec3('#141218')};
const vec3 ACCENT = ${vec3('#CFBDFF')};
float cover(float y, float edge, float aa) { return clamp((y - edge) / aa + 0.5, 0.0, 1.0); }
vec3 picture(vec2 P, float t, float aa) {
  vec3 c = mix(SKY_TOP, SKY_HOR, clamp(P.y / 0.62, 0.0, 1.0));
  vec2 d = P - vec2(0.68 * PIC, 0.18 + 0.5 * (mod(t, 90.0) / 90.0));
  float edge = 0.1 * (1.0 + 0.075 * cos(9.0 * atan(d.x, -d.y)));
  c = mix(c, SUN, clamp((edge - length(d)) / aa + 0.5, 0.0, 1.0));
  float u = P.x / PIC;
  float x = u + t * 0.02;
  c = mix(c, BACK, cover(P.y, 0.56 - 0.07 * sin(x * 5.1 + 0.6) - 0.035 * sin(x * 11.3 + 1.7), aa));
  x = u + t * 0.05;
  c = mix(c, MID, cover(P.y, 0.68 - 0.06 * sin(x * 7.3 + 2.1) - 0.03 * sin(x * 15.7 + 0.4), aa));
  x = u + t * 0.11;
  c = mix(c, FRONT, cover(P.y, 0.8 - 0.05 * sin(x * 9.1 + 4.2) - 0.025 * sin(x * 21.1 + 1.3), aa));
  return c;
}
float box(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec2 s = vec2(vUv.x * uAspect, 1.0 - vUv.y); // screen units: height 1, y down
  float px = fwidth(s.y);
  float k = max(uAspect / PIC, 1.0); // cover crop, like object-fit: cover
  vec2 P = vec2((s.x - (uAspect - PIC * k) * 0.5) / k, (s.y - (1.0 - k) * 0.5) / k);
  float aa = max(px / k, 1e-4);
  float t = uMedia + uOffset;
  vec3 c = picture(P, t, aa);
  if (uFlash.x >= 0.0) c = mix(picture(P, uFlash.y, aa), c, uFlash.x);
  if (uGrain > 0.5) c += (hash(floor(s / px) + mod(floor(t * 24.0), 997.0) * 7.0) - 0.5) * 0.04;
  float m = min(uAspect, 1.0);
  if (uPaused > 0.5) {
    c = mix(c, vec3(dot(c, vec3(0.299, 0.587, 0.114))), 0.3) * 0.8;
    float bw = 0.07 * m, bh = 0.26 * m;
    vec2 q = s - vec2(uAspect * 0.5, 0.46);
    float dd = min(box(q + vec2(1.1 * bw, 0.0), vec2(bw, bh) * 0.5, bw * 0.5), box(q - vec2(1.1 * bw, 0.0), vec2(bw, bh) * 0.5, bw * 0.5));
    c = mix(c, vec3(1.0), 0.88 * clamp(0.5 - dd / px, 0.0, 1.0));
  }
  // The transport bar: track at ink 12 %, fill to media time over the 2:10:00 runtime, a 3 px head.
  float prog = clamp(t / ${F.runtime.toFixed(1)}, 0.0, 1.0);
  float bh = max(0.035, 1.5 * px), inset = max(0.05 * uAspect, 2.0 * px);
  float bx = inset + (uAspect - 2.0 * inset) * prog;
  float band = step(abs(s.y - 0.955), bh * 0.5) * step(inset, s.x) * step(s.x, uAspect - inset);
  c = mix(c, INK, 0.12 * band);
  c = mix(c, FILL, band * step(s.x, bx));
  c = mix(c, vec3(1.0), step(abs(s.x - bx), 1.5 * px) * step(abs(s.y - 0.955), bh * 1.2));
  // Glyph pop: scale 0.6 -> 1, then a fade, over 700 ms (from the atlas cells). Always sampled,
  // then masked: the texture fetch stays out of non-uniform control flow.
  float g = uGlyphT;
  float gs = 0.6 + 0.4 * (1.0 - pow(1.0 - min(1.0, g / 0.3), 3.0));
  float fade = g < 0.4 ? 1.0 : 1.0 - (g - 0.4) / 0.6;
  float R = m * 0.2 * gs * 1.35 * ${(CELL / 2 / CELL_R).toFixed(4)};
  vec2 lc = (s - vec2(uAspect * 0.5, 0.46)) / (2.0 * R) + 0.5;
  float inCell = step(0.0, lc.x) * step(lc.x, 1.0) * step(0.0, lc.y) * step(lc.y, 1.0);
  lc = clamp(lc, 0.0, 1.0);
  vec2 cuv = vec2((uGlyph + lc.x) * ${(CELL / AW).toFixed(6)}, 1.0 - (${CELL_Y.toFixed(1)} + lc.y * ${CELL.toFixed(1)}) / ${AH.toFixed(1)});
  vec3 cell = texture2D(uAtlas, cuv).rgb * inCell * fade * step(0.0, uGlyph);
  c = mix(c, GROUND, cell.g * 0.6);
  c = mix(c, vec3(1.0), cell.r);
  // Press ripple on the screen that pressed.
  if (uRim.y >= 0.0) {
    float r = max(uAspect, 1.0) * 0.5 * (0.2 + 0.5 * uRim.y);
    float dd = length(s - vec2(uAspect * 0.5, 0.5));
    c = mix(c, INK, 0.22 * (1.0 - uRim.y) * clamp((r - dd) / px + 0.5, 0.0, 1.0));
  }
  // Hover: a light rim inside the screen edge.
  float e = min(min(s.x, uAspect - s.x), min(s.y, 1.0 - s.y));
  c += ACCENT * uRim.x * (0.08 + 0.4 * (1.0 - smoothstep(0.0, 0.05, e)));
  float corner = clamp(0.5 - box(s - vec2(uAspect * 0.5, 0.5), vec2(uAspect, 1.0) * 0.5, uCorner) / px, 0.0, 1.0);
  gl_FragColor = vec4(c, uFade * corner);
}`;
}

// The screens: one instanced draw; each instance carries its screen's values.
const VERT_FILM = /* glsl */ `
attribute vec4 aA;
attribute vec4 aB;
attribute vec4 aC;
varying vec2 vUv;
varying vec4 vA;
varying vec4 vB;
varying vec4 vC;
void main() {
  vUv = uv;
  vA = aA;
  vB = aB;
  vC = aC;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;

// The bezels: three's matcap lookup, with each vertex moved by its own device's matrix. The matcap
// texture holds sRGB values and the output is sRGB, so no conversion either way (exact colours).
const VERT_BEZEL = /* glsl */ `
attribute float aDev;
uniform mat4 uDev[4];
uniform float uAlpha[4];
varying vec2 vMc;
varying float vA;
void main() {
  int i = int(aDev + 0.5);
  mat4 m = uDev[i];
  vA = uAlpha[i];
  vec4 mv = modelViewMatrix * m * vec4(position, 1.0);
  vec3 n = normalize(mat3(modelViewMatrix) * mat3(m) * normal);
  vec3 viewDir = normalize(-mv.xyz);
  vec3 x = normalize(vec3(viewDir.z, 0.0, -viewDir.x));
  vec3 y = cross(viewDir, x);
  vMc = vec2(dot(x, n), dot(y, n)) * 0.495 + 0.5;
  gl_Position = vA > 0.003 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const FRAG_BEZEL = /* glsl */ `
uniform sampler2D uMatcap;
varying vec2 vMc;
varying float vA;
void main() {
  gl_FragColor = vec4(texture2D(uMatcap, vMc).rgb, vA);
}`;

// Camera-facing quads: an instance's translation is its centre, its x and y scale its size.
const VERT_BILLBOARD = /* glsl */ `
attribute vec4 aCol;
attribute vec4 aRect;
uniform float uTop;
varying vec2 vQ;
varying vec2 vUv;
varying vec4 vCol;
void main() {
  vec4 mv = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);
  vec2 p = position.xy - vec2(0.0, uTop);
  mv.xy += p * vec2(instanceMatrix[0][0], instanceMatrix[1][1]);
  gl_Position = projectionMatrix * mv;
  vQ = position.xy * 2.0;
  vUv = vec2(mix(aRect.x, aRect.z, uv.x), mix(aRect.w, aRect.y, uv.y));
  vCol = aCol;
}`;

const FRAG_LABEL = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying vec4 vCol;
void main() {
  gl_FragColor = vec4(${vec3('#CAC4CF')}, texture2D(uAtlas, vUv).r * vCol.a);
}`;

// Cues, with premultiplied blending: alpha 0 adds light (the tail), alpha 1 covers (the head).
const FRAG_CUE = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vQ;
varying vec2 vUv;
varying vec4 vCol;
void main() {
  vec3 m = texture2D(uAtlas, vUv).rgb;
  if (vCol.a < 0.0) {
    float k = smoothstep(1.0, 0.0, length(vQ));
    gl_FragColor = vec4(vCol.rgb * (-vCol.a) * k * k, 0.0);
  } else {
    vec3 c = mix(${vec3('#FFB2B7')}, ${vec3('#610F1E')}, m.r);
    gl_FragColor = vec4(c * m.g * vCol.a, m.g * vCol.a);
  }
}`;

const VERT_RING = /* glsl */ `
uniform float uHalf;
varying vec2 vQ;
void main() {
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * 2.0 * uHalf;
  gl_Position = projectionMatrix * mv;
  vQ = position.xy * 2.0;
}`;

const FRAG_RING = /* glsl */ `
uniform float uHalf;
uniform float uRadius;
uniform float uWidth;
uniform float uAlpha;
varying vec2 vQ;
void main() {
  float d = length(vQ) * uHalf;
  float k = 1.0 - smoothstep(0.0, uWidth, abs(d - uRadius));
  gl_FragColor = vec4(${vec3('#FFB2B7')}, k * uAlpha);
}`;

const VERT_RIPPLE = /* glsl */ `
attribute vec3 aT;
varying vec2 vQ;
varying vec3 vT;
void main() {
  vQ = position.xy * 2.0;
  vT = aT;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;

const FRAG_RIPPLE = /* glsl */ `
varying vec2 vQ;
varying vec3 vT;
void main() {
  float t = vT.x;
  float r = vT.y * (0.2 + 1.4 * (1.0 - pow(1.0 - t, 3.0)));
  float k = 1.0 - smoothstep(0.0, vT.z, abs(length(vQ) - r));
  gl_FragColor = vec4(${vec3('#FFB2B7')}, k * 0.6 * (1.0 - t));
}`;

const VERT_DUST = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform float uScale;
uniform vec3 uMin;
uniform vec3 uSize;
varying float vEdge;
void main() {
  vec3 dir = normalize(vec3(sin(aSeed * 12.9898), cos(aSeed * 7.233), sin(aSeed * 3.17) * 0.5));
  vec3 q = mod(position - uMin + dir * uTime * 0.01, uSize);
  vec3 n = abs(q / uSize * 2.0 - 1.0);
  vEdge = 1.0 - smoothstep(0.55, 1.0, max(n.x, n.y)); // a soft edge, never a hard box
  vec4 mv = modelViewMatrix * vec4(q + uMin, 1.0);
  gl_PointSize = max(1.0, 0.045 * uScale / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG_DUST = /* glsl */ `
varying float vEdge;
void main() {
  float k = smoothstep(0.5, 0.15, length(gl_PointCoord - 0.5));
  gl_FragColor = vec4(${vec3('#CFBDFF')}, k * 0.18 * vEdge);
}`;

// ---- the view --------------------------------------------------------------------------------

export async function mountHero3D(host) {
  const C = host.composition;
  const stage = host.stage;
  const fine = host.pointer === 'fine';
  const high = host.quality === 'T2-high';
  const canvas = document.createElement('canvas');
  canvas.className = 'stage-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.dataset.tier = 'T2';

  let renderer = null;
  let disposed = false;
  const owned = []; // geometries, materials and textures to free
  const own = (x) => (owned.push(x), x);

  function teardown() {
    disposed = true;
    if (renderer) {
      renderer.setAnimationLoop(null);
      for (const x of owned) x.dispose();
      renderer.dispose();
      if (!lost) renderer.forceContextLoss();
      renderer = null;
    }
    canvas.remove();
  }

  let lost = false;
  try {
    stage.appendChild(canvas);
    const w0 = Math.max(1, stage.clientWidth), h0 = Math.max(1, stage.clientHeight);
    const pr0 = host.pixelRatio(w0, h0);
    renderer = new WebGLRenderer({
      canvas,
      antialias: pr0 < 1.5,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: true,
    });
    renderer.setClearColor('#141218', 1);
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.setPixelRatio(pr0);
    renderer.setSize(w0, h0, false);

    // ---- slice 1: matcaps, the label atlas, glow and shadow ------------------------------------
    await host.idle();
    try {
      await Promise.race([document.fonts.load('600 24px Lexend'), new Promise((r) => setTimeout(r, 1500))]);
    } catch {
      /* the fallback face draws the labels */
    }
    if (disposed) throw new Error('disposed');
    const badgeCap = own(
      matcap(
        [[0, '#F3EDFF'], [0.3, '#CFBDFF'], [0.66, '#6848BC'], [1, '#2A1460']],
        [0.36, 0.3, 0.82],
        [
          { color: '#C331D8', alpha: 0.6, from: 0.7, side: [0.35, 0.5, 1, 0.5] },
          { color: '#D86B75', alpha: 0.35, from: 0.72, side: [0.7, 0.3, 0.05, 0.95] },
        ],
      ),
    );
    const deviceCap = own(
      matcap([[0, '#4A474F'], [0.35, '#3A383E'], [1, '#141218']], [0.4, 0.34, 0.8], [{ color: '#9879EF', alpha: 0.22, from: 0.8 }]),
    );
    deviceCap.colorSpace = NoColorSpace; // read raw by the bezel shader, which outputs sRGB as is
    const A = atlas(C);
    own(A.texture);
    const glowTex = own(radial(64, [[0, 1], [0.25, 0.55], [0.6, 0.12], [1, 0]]));
    const shadowTex = own(radial(128, [[0, 1], [0.5, 0.45], [1, 0]]));

    // ---- slice 2: geometry and the scene ---------------------------------------------------------
    await host.idle();
    if (disposed) throw new Error('disposed');
    const scene = new Scene();
    scene.matrixWorldAutoUpdate = false;
    const camera = new PerspectiveCamera(30, w0 / h0, 0.5, 80);
    const root = new Group();
    scene.add(root);

    // The badge.
    const badgeG = new Group();
    root.add(badgeG);
    const badgeGeo = (() => {
      const g = new ExtrudeGeometry(badgeShape(), {
        depth: 0.22, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelOffset: -0.05, bevelSegments: 3, curveSegments: 6,
      });
      g.translate(0, 0, -0.11);
      g.deleteAttribute('uv');
      g.deleteAttribute('normal');
      return own(weld([g]));
    })();
    const badge = new Mesh(badgeGeo, own(new MeshMatcapMaterial({ matcap: badgeCap })));
    badgeG.add(badge);
    const dotGeo = own(new CylinderGeometry(DOT_R, DOT_R, 0.22, 32));
    dotGeo.rotateX(Math.PI / 2);
    const dot = new Mesh(dotGeo, own(new MeshBasicMaterial({ color: '#FFB2B7' })));
    dot.position.set(DOT_X, DOT_Y, FRONT - 0.11);
    badgeG.add(dot);
    const glowMat = own(
      new MeshBasicMaterial({ map: glowTex, color: '#FF8A65', transparent: true, opacity: 0.5, blending: AdditiveBlending, depthWrite: false }),
    );
    const glow = new Mesh(own(new PlaneGeometry(1.5, 1.5)), glowMat);
    glow.position.set(DOT_X, DOT_Y, 0.02);
    glow.renderOrder = 4;
    badgeG.add(glow);
    const ringMat = own(
      new ShaderMaterial({
        uniforms: { uHalf: { value: 1 }, uRadius: { value: 0 }, uWidth: { value: 0.05 }, uAlpha: { value: 0 } },
        vertexShader: VERT_RING,
        fragmentShader: FRAG_RING,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
    const quad = own(new PlaneGeometry(1, 1));
    const ring = new Mesh(quad, ringMat);
    ring.position.set(DOT_X, DOT_Y, FRONT + 0.03);
    ring.frustumCulled = false;
    ring.renderOrder = 6;
    ring.visible = false;
    badgeG.add(ring);
    const shadow = new Mesh(
      quad,
      own(new MeshBasicMaterial({ color: '#000000', alphaMap: shadowTex, transparent: true, opacity: 0.35, depthWrite: false })),
    );
    shadow.rotation.x = -Math.PI / 2 + 0.42;
    shadow.scale.set(3.4, 1.1, 1);
    shadow.renderOrder = 1;
    root.add(shadow);

    // Devices. Each device is a transform (an empty group); the four bezels draw as one merged
    // mesh (a matcap shader that picks its device's matrix and opacity), and the four screens as
    // one instanced FILM draw with per-screen values. Same look as four matcap meshes and four
    // film materials, at a quarter of the draw calls (the frame budget in 3.9).
    const shared = {
      uMedia: { value: 0 },
      uGrain: { value: high ? 1 : 0 },
      uAtlas: { value: A.texture },
    };
    const dev = [], screenSize = [], boxes = [], screenLocal = [], parts = [];
    for (let d = 0; d < 4; d++) {
      const k = KIT[d];
      const g = new Group();
      root.add(g);
      dev.push(g);
      const geo = bezelGeometry(d);
      boxes.push(geo.boundingBox);
      parts.push(geo);
      const sw = k.w - 2 * k.px, sh = k.h - 2 * k.py;
      screenSize.push([sw, sh]);
      screenLocal.push(new Matrix4().makeScale(sw, sh, 1).setPosition(0, 0, DEV_FRONT + 0.003));
    }
    const bezelMat = own(
      new ShaderMaterial({
        uniforms: {
          uDev: { value: [new Matrix4(), new Matrix4(), new Matrix4(), new Matrix4()] },
          uAlpha: { value: [0, 0, 0, 0] },
          uMatcap: { value: deviceCap },
        },
        vertexShader: VERT_BEZEL,
        fragmentShader: FRAG_BEZEL,
        transparent: true,
      }),
    );
    const bezels = new Mesh(own(mergeDevices(parts)), bezelMat);
    bezels.renderOrder = 2;
    root.add(bezels);

    const scrGeo = own(new PlaneGeometry(1, 1));
    const scrA = new InstancedBufferAttribute(new Float32Array(16), 4); // offset, paused, glyph, glyphT
    const scrB = new InstancedBufferAttribute(new Float32Array(16), 4); // flash, flashFrom, hover, press
    const scrC = new InstancedBufferAttribute(new Float32Array(16), 4); // fade, aspect, corner
    scrGeo.setAttribute('aA', scrA);
    scrGeo.setAttribute('aB', scrB);
    scrGeo.setAttribute('aC', scrC);
    const screens = new InstancedMesh(
      scrGeo,
      own(
        new ShaderMaterial({
          uniforms: shared,
          vertexShader: VERT_FILM,
          fragmentShader: filmShader({ ...C.FILM, runtime: C.RUNTIME }),
          transparent: true,
        }),
      ),
      4,
    );
    screens.renderOrder = 3;
    screens.count = 0;
    root.add(screens);

    // Name labels: one instanced draw, camera-facing, sized in CSS px at layout.
    const labelMat = own(
      new ShaderMaterial({
        uniforms: { uAtlas: { value: A.texture }, uTop: { value: 0.5 } },
        vertexShader: VERT_BILLBOARD,
        fragmentShader: FRAG_LABEL,
        transparent: true,
        depthWrite: false,
      }),
    );
    const labelGeo = own(new PlaneGeometry(1, 1));
    const labelCol = new InstancedBufferAttribute(new Float32Array(16), 4);
    const labelRect = new InstancedBufferAttribute(new Float32Array(16), 4);
    labelGeo.setAttribute('aCol', labelCol);
    labelGeo.setAttribute('aRect', labelRect);
    const labels = new InstancedMesh(labelGeo, labelMat, 4);
    labels.frustumCulled = false;
    labels.renderOrder = 7;
    labels.count = 0;
    root.add(labels); // in the pivot group: instance data only changes when a label does

    // Cues: 64 billboards, 16 per path at most.
    const MAXQ = 64;
    const cueMat = own(
      new ShaderMaterial({
        uniforms: { uAtlas: { value: A.texture }, uTop: { value: 0 } },
        vertexShader: VERT_BILLBOARD,
        fragmentShader: FRAG_CUE,
        transparent: true,
        depthWrite: false,
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
      }),
    );
    const cueGeo = own(new PlaneGeometry(1, 1));
    const cueCol = new InstancedBufferAttribute(new Float32Array(MAXQ * 4), 4);
    const cueRect = new InstancedBufferAttribute(new Float32Array(MAXQ * 4), 4);
    cueGeo.setAttribute('aCol', cueCol);
    cueGeo.setAttribute('aRect', cueRect);
    const cues = new InstancedMesh(cueGeo, cueMat, MAXQ);
    cues.frustumCulled = false;
    cues.renderOrder = 8;
    cues.count = 0;
    scene.add(cues);

    // Arrival ripples: 4 SDF rings in the screens' planes.
    const ripMat = own(
      new ShaderMaterial({
        vertexShader: VERT_RIPPLE,
        fragmentShader: FRAG_RIPPLE,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
    const ripGeo = own(new PlaneGeometry(1, 1));
    const ripT = new InstancedBufferAttribute(new Float32Array(12), 3);
    ripGeo.setAttribute('aT', ripT);
    const ripples = new InstancedMesh(ripGeo, ripMat, 4);
    ripples.frustumCulled = false;
    ripples.renderOrder = 5;
    ripples.count = 0;
    scene.add(ripples);

    // Dust: 150 on coarse pointers, 400 on fine ones, 1200 on T2-high.
    const DUST = high ? 1200 : fine ? 400 : 150;
    const dustGeo = own(new BufferGeometry());
    {
      let seed = 0x9e3779b9;
      const rnd = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const p = new Float32Array(DUST * 3), s = new Float32Array(DUST);
      for (let i = 0; i < DUST; i++) {
        p[i * 3] = (rnd() - 0.5) * 18;
        p[i * 3 + 1] = (rnd() - 0.5) * 11;
        p[i * 3 + 2] = -5 + rnd() * 8;
        s[i] = rnd() * 100;
      }
      dustGeo.setAttribute('position', new BufferAttribute(p, 3));
      dustGeo.setAttribute('aSeed', new BufferAttribute(s, 1));
    }
    const dustMat = own(
      new ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uScale: { value: 400 },
          uMin: { value: new Vector3(-9, -5.5, -5) },
          uSize: { value: new Vector3(18, 11, 8) },
        },
        vertexShader: VERT_DUST,
        fragmentShader: FRAG_DUST,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
    const dust = new Points(dustGeo, dustMat);
    dust.renderOrder = 9;
    root.add(dust);
    // Everything is framed to stay in view, so per-object frustum tests are wasted work.
    scene.traverse((o) => (o.frustumCulled = false));

    // ---- layout and framing (3.6 "Camera", "Units and layouts", "Stage modes") -----------------
    let W = w0, H = h0;
    let mode = host.mode();
    let devices = host.devices;
    let prDrops = 0;
    const rest = [null, null, null, null]; // per device, relative to the pivot: x y z ry rz s
    const bL = new Vector3(); // the badge, relative to the pivot
    const holeW = new Vector3(); // the play hole's centroid, in the world, at rest
    const fit = { z: 14, cx: 0, cy: 0, offX: 0, offY: 0, ubx: 0, uby: 0, rb: 1, s0: 1, px: 0, py: 0, fx: 0, fy: 0 };
    const labelSize = [[0, 0], [0, 0], [0, 0], [0, 0]];
    const labelY = [0, 0, 0, 0];
    let showLabels = false;
    let viewE = -1;
    let needsLayout = true;
    const v = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), m4 = new Matrix4(), m4b = new Matrix4();
    const proj = new Float32Array(2);

    const cssVar = (name, dflt) => {
      const x = parseFloat(getComputedStyle(stage).getPropertyValue(name));
      return Number.isFinite(x) ? x : dflt;
    };
    const relRect = (el) => {
      if (!el || el.hidden) return null;
      const r = el.getBoundingClientRect();
      if (!r.width) return null;
      const s = canvas.getBoundingClientRect();
      return [r.left - s.left, r.top - s.top, r.right - s.left, r.bottom - s.top];
    };

    function chooseLayout(aspect) {
      let L = aspect >= 1.6 ? 'wide' : aspect >= 1.1 ? 'medium' : 'portrait';
      if (devices === 4 && L === 'portrait') L = 'medium';
      if (devices === 3 && L === 'medium') return { badge: MEDIUM3.badge.slice(), dev: MEDIUM3.dev.map((e) => e && e.slice()) };
      const src = L === 'portrait' ? PORTRAIT : WIDE;
      const fx = L === 'medium' ? 0.8 : 1, fy = L === 'medium' ? 1.15 : 1;
      const [bx, by, bz] = src.badge;
      const out = { badge: [bx * fx, by * fy, bz], dev: [] };
      for (let d = 0; d < 4; d++) {
        const e = src.dev[d];
        if (!e || (devices === 3 && d === 2)) {
          out.dev.push(null);
          continue;
        }
        let x = e[0] * fx, y = e[1] * fy;
        if (devices === 3 && L !== 'portrait') {
          // Below 768: three devices, pulled 25% closer to the badge (the overlap rule pushes back).
          x = out.badge[0] + (x - out.badge[0]) * 0.75;
          y = out.badge[1] + (y - out.badge[1]) * 0.75;
        }
        out.dev.push([x, y, e[2], e[3], e[4], e[5]]);
      }
      return out;
    }

    /** Puts every object at rest (no parallax, entrance done, p = 0) for measuring. */
    function poseRest() {
      root.rotation.set(0, 0, 0);
      badgeG.position.copy(bL);
      badgeG.rotation.set(-0.08, 0, 0);
      for (let d = 0; d < 4; d++) {
        const r = rest[d];
        if (!r) continue;
        dev[d].position.set(r[0], r[1], r[2]);
        dev[d].rotation.set(0, r[3], r[4]);
        dev[d].scale.setScalar(r[5]);
      }
      scene.updateMatrixWorld(true);
    }

    function project(x, y, z) {
      v.set(x, y, z).project(camera);
      proj[0] = (v.x + 1) * 0.5 * W;
      proj[1] = (1 - v.y) * 0.5 * H;
      return proj;
    }

    // Projected rest bounds, in full-image px for the current camera: per device [x0 y0 x1 y1]
    // (the device alone, and with its label), the badge circle, and everything together.
    const devB = [new Float32Array(4), new Float32Array(4), new Float32Array(4), new Float32Array(4)];
    const labB = [new Float32Array(4), new Float32Array(4), new Float32Array(4), new Float32Array(4)];
    const all = new Float32Array(4);
    const badgePx = new Float32Array(4); // cx, cy, radius (cookie), dot radius
    const dotPx = new Float32Array(2);
    function measure() {
      all[0] = all[1] = Infinity;
      all[2] = all[3] = -Infinity;
      const grow = (b, x, y) => {
        if (x < b[0]) b[0] = x;
        if (y < b[1]) b[1] = y;
        if (x > b[2]) b[2] = x;
        if (y > b[3]) b[3] = y;
      };
      // The badge: its centre, the cookie's outer radius, and the dot (which pokes out of the rim).
      v2.set(0, 0, FRONT);
      badgeG.localToWorld(v2);
      let p = project(v2.x, v2.y, v2.z);
      badgePx[0] = p[0];
      badgePx[1] = p[1];
      v2.set(1.6, 0, FRONT);
      badgeG.localToWorld(v2);
      p = project(v2.x, v2.y, v2.z);
      fit.rb = Math.hypot(p[0] - badgePx[0], p[1] - badgePx[1]);
      badgePx[2] = fit.rb * (111.8 / 104);
      v2.set(DOT_X, DOT_Y, FRONT);
      badgeG.localToWorld(v2);
      p = project(v2.x, v2.y, v2.z);
      dotPx[0] = p[0];
      dotPx[1] = p[1];
      badgePx[3] = (fit.rb * DOT_R) / 1.6;
      grow(all, badgePx[0] - badgePx[2], badgePx[1] - badgePx[2]);
      grow(all, badgePx[0] + badgePx[2], badgePx[1] + badgePx[2]);
      grow(all, dotPx[0] - badgePx[3], dotPx[1] - badgePx[3]);
      grow(all, dotPx[0] + badgePx[3], dotPx[1] + badgePx[3]);
      for (let d = 0; d < 4; d++) {
        const b = devB[d];
        b[0] = b[1] = Infinity;
        b[2] = b[3] = -Infinity;
        if (!rest[d]) continue;
        const bb = boxes[d];
        for (let i = 0; i < 8; i++) {
          v2.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z);
          dev[d].localToWorld(v2);
          const p = project(v2.x, v2.y, v2.z);
          grow(b, p[0], p[1]);
        }
        // Labels are a fixed CSS size, so they count for the frame and the obstacles but never
        // for the badge-overlap push (that would feed back through the camera distance). A label
        // wider than its device hangs off the side away from the badge.
        const lb = labB[d];
        lb.set(b);
        v2.set(0, labelY[d], DEV_FRONT);
        dev[d].localToWorld(v2);
        const p = project(v2.x, v2.y, v2.z);
        const lw = labelPx() * A.labels[d].aspect * 1.6, lh = labelPx() * 1.6;
        const side = p[0] < badgePx[0] ? -1 : 1;
        labelShiftPx[d] = side * Math.max(0, lw / 2 - (b[2] - b[0]) / 2);
        if (showLabels) {
          grow(lb, p[0] + labelShiftPx[d] - lw / 2, p[1]);
          grow(lb, p[0] + labelShiftPx[d] + lw / 2, p[1] + lh);
        }
        grow(all, lb[0], lb[1]);
        grow(all, lb[2], lb[3]);
      }
    }
    const labelShiftPx = new Float32Array(4);
    const labelShift = new Float32Array(4); // the same, in scene units

    let rootScale = 1;
    const labelPx = () => (devices === 4 ? 13 : 12) * rootScale;

    // The region the composition must fit, in canvas px, and things it must stay clear of.
    const region = { x0: 0, y0: 0, x1: 1, y1: 1, bx: -1 };
    let obstacles = [];

    function placeFor(z) {
      camera.position.set(fit.cx, fit.cy, z);
      camera.updateMatrixWorld();
      measure();
      const mx = MARGIN * (region.x1 - region.x0), my = MARGIN * (region.y1 - region.y0);
      let ok;
      if (region.bx >= 0) {
        fit.offX = badgePx[0] - region.bx;
        ok = badgePx[0] - all[0] <= region.bx - region.x0 - mx && all[2] - badgePx[0] <= region.x1 - region.bx - mx;
      } else {
        fit.offX = (all[0] + all[2]) / 2 - (region.x0 + region.x1) / 2;
        ok = all[2] - all[0] <= region.x1 - region.x0 - 2 * mx;
      }
      fit.offY = (all[1] + all[3]) / 2 - (region.y0 + region.y1) / 2;
      ok = ok && all[3] - all[1] <= region.y1 - region.y0 - 2 * my;
      if (!ok) return false;
      for (const o of obstacles) {
        for (let d = 0; d < 4; d++) {
          if (!rest[d]) continue;
          const b = labB[d];
          if (b[0] - fit.offX < o[2] + 6 && b[2] - fit.offX > o[0] - 6 && b[1] - fit.offY < o[3] + 6 && b[3] - fit.offY > o[1] - 6) return false;
        }
      }
      return true;
    }

    function fitZ(zBase) {
      if (placeFor(zBase)) return zBase;
      const zMax = zBase * 4;
      let lo = zBase, hi = zBase * 1.5;
      while (!placeFor(hi)) {
        if (hi >= zMax) {
          // Nothing fits (a very narrow region): take the farthest framing and let it overhang.
          placeFor(zMax);
          return zMax;
        }
        lo = hi;
        hi = Math.min(zMax, hi * 1.5);
      }
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        if (placeFor(mid)) hi = mid;
        else lo = mid;
      }
      placeFor(hi);
      return hi;
    }

    /** The rule "no device overlaps the badge silhouette": push a device straight away from the
     * badge, in screen px, until its projected box clears the cookie and the dot. */
    function resolveOverlaps() {
      let moved = false;
      for (let d = 0; d < 4; d++) {
        if (!rest[d]) continue;
        const b = devB[d];
        const hits = (dx, dy) =>
          boxCircle(b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy, badgePx[0], badgePx[1], badgePx[2] + 6) ||
          boxCircle(b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy, dotPx[0], dotPx[1], badgePx[3] + 8);
        if (!hits(0, 0)) continue;
        let ux = (b[0] + b[2]) / 2 - badgePx[0], uy = (b[1] + b[3]) / 2 - badgePx[1];
        const len = Math.hypot(ux, uy) || 1;
        ux /= len;
        uy /= len;
        let t = 0;
        while (t < 2000 && hits(ux * t, uy * t)) t += 3;
        // px -> scene units at the device's depth
        const depth = camera.position.z - rest[d][2];
        const wpp = (2 * depth * Math.tan((camera.fov * Math.PI) / 360)) / H;
        rest[d][0] += ux * t * wpp;
        rest[d][1] -= uy * t * wpp;
        moved = true;
      }
      return moved;
    }

    function doLayout() {
      const w = stage.clientWidth, h = stage.clientHeight;
      if (w < 2 || h < 2) return false;
      needsLayout = false;
      W = w;
      H = h;
      mode = host.mode();
      devices = host.devices;
      showLabels = devices === 4;
      rootScale = (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16;
      const floor = W >= 2560 ? 0.75 : Math.min(1, window.devicePixelRatio || 1);
      renderer.setPixelRatio(Math.max(floor, host.pixelRatio(W, H) - 0.25 * prDrops));
      renderer.setSize(W, H, false);

      const aspect = W / H;
      camera.aspect = aspect;
      camera.fov = aspect >= 1.1 ? 30 : 38;
      camera.clearViewOffset();
      camera.updateProjectionMatrix();

      // Region and obstacles.
      const hero = stage.closest('.hero') || document;
      obstacles = [];
      if (mode === 'backdrop') {
        const bx = cssVar('--bx', 0.68), rl = cssVar('--rl', 0.42);
        const foot = relRect(hero.querySelector('.stage-foot'));
        // The text column: the composition stays right of --rl and of the text's real boxes.
        let textRight = 0;
        for (const el of hero.querySelectorAll('.hero-inner > :not(.hero-stage)')) {
          const r = relRect(el);
          if (r) textRight = Math.max(textRight, r[2]);
        }
        region.x0 = Math.min(bx * W - 0.18 * W, Math.max(rl * W, textRight + 0.02 * W));
        region.x1 = W;
        region.y0 = 0;
        region.y1 = foot ? Math.min(H, foot[1] - 8) : H * 0.86;
        region.bx = bx * W;
      } else {
        region.x0 = 0;
        region.y0 = 0;
        region.x1 = W;
        region.y1 = H;
        region.bx = -1;
      }
      const stop = relRect(hero.querySelector('.stop'));
      if (stop) obstacles.push(stop);

      // Region aspect picks the layout: the stage itself in box mode; the part the composition may
      // use in backdrop mode (it never drops below medium there, since 4 devices show from 1024).
      const ra =
        region.bx >= 0
          ? (2 * Math.min(region.bx - region.x0, region.x1 - region.bx)) / Math.max(1, region.y1 - region.y0)
          : aspect;
      const L = chooseLayout(region.bx >= 0 ? Math.max(1.1, ra) : ra);

      // Rest transforms, relative to a pivot at the composition's centre.
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      const ext = (x, y, hw, hh) => {
        x0 = Math.min(x0, x - hw);
        x1 = Math.max(x1, x + hw);
        y0 = Math.min(y0, y - hh);
        y1 = Math.max(y1, y + hh);
      };
      ext(L.badge[0], L.badge[1], 1.75, 1.75);
      for (let d = 0; d < 4; d++) if (L.dev[d]) ext(L.dev[d][0], L.dev[d][1], (KIT[d].w / 2) * L.dev[d][5], (KIT[d].h / 2) * L.dev[d][5]);
      const pcx = (x0 + x1) / 2, pcy = (y0 + y1) / 2;
      bL.set(L.badge[0] - pcx, L.badge[1] - pcy, L.badge[2]);
      for (let d = 0; d < 4; d++) {
        const e = L.dev[d];
        rest[d] = e ? [e[0] - pcx, e[1] - pcy, e[2], e[3], e[4], e[5]] : null;
        labelY[d] = boxes[d].min.y - 0.05;
      }
      root.position.set(0, 0, 0);
      fit.cx = 0;
      fit.cy = 0;
      shadow.position.set(bL.x, bL.y - 1.92, bL.z + 0.15);
      // Dust stays around the composition, so the text side of a backdrop is plain ground.
      const du = dustMat.uniforms;
      du.uMin.value.set(x0 - pcx - 0.8, y0 - pcy - 0.8, -4);
      du.uSize.value.set(x1 - x0 + 1.6, y1 - y0 + 1.6, 5.5);

      const zBase = W < 480 ? 16 : 14;
      for (let round = 0; round < 4; round++) {
        poseRest();
        fit.z = fitZ(zBase);
        if (!resolveOverlaps()) break;
      }
      poseRest();
      placeFor(fit.z);

      // The play hole's centroid at rest: the scroll dolly moves the camera along the line to it.
      holeW.set(HOLE_X, 0, FRONT);
      badgeG.localToWorld(holeW);

      // Fade-in: the first frame puts the badge where the poster drew it, then the framing settles
      // into the fitted one while the devices land (0.9 s, --ease).
      fit.ubx = badgePx[0];
      fit.uby = badgePx[1];
      fit.fx = fit.ubx - fit.offX;
      fit.fy = fit.uby - fit.offY;
      const pr = host.poster();
      const b = C.BADGE;
      fit.px = pr.x + b.cx * pr.scale;
      fit.py = pr.y + b.cy * pr.scale;
      const rPoster = 104 * (b.size / 256) * pr.scale;
      fit.s0 = rPoster > 1 && fit.rb > 1 ? rPoster / fit.rb : 1;
      viewE = -1;

      // Labels: CSS px tall at their device's depth, camera-facing.
      for (let d = 0; d < 4; d++) {
        if (!rest[d]) continue;
        const depth = fit.z - rest[d][2];
        const wpp = (2 * depth * Math.tan((camera.fov * Math.PI) / 360)) / H;
        const hW = labelPx() * 1.6 * wpp;
        labelSize[d][0] = hW * A.labels[d].aspect;
        labelSize[d][1] = hW;
        labelShift[d] = labelShiftPx[d] * wpp;
      }
      dustMat.uniforms.uScale.value = (H * renderer.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360));
      return true;
    }

    function applyView(e) {
      if (e >= 1) {
        if (viewE !== 1) {
          camera.setViewOffset(W, H, fit.offX, fit.offY, W, H);
          viewE = 1;
        }
        return;
      }
      const s = fit.s0 + (1 - fit.s0) * e;
      const cx = fit.px + (fit.fx - fit.px) * e, cy = fit.py + (fit.fy - fit.py) * e;
      camera.setViewOffset(W, H, fit.ubx - cx / s, fit.uby - cy / s, W / s, H / s);
      viewE = e;
    }

    // ---- per-frame state -------------------------------------------------------------------------
    let firstT = -1, lastT = -1;
    let yaw = 0, pitch = 0, bYaw = 0, bPitch = 0, tx = 0, ty = 0;
    const hov = new Float32Array(4);
    let hover = -1;
    let resting = false;
    const alpha = new Float32Array(4);
    const curve = new QuadraticBezierCurve3(new Vector3(), new Vector3(), new Vector3());
    const pA = new Vector3(), pB = new Vector3(), dotW = new Vector3();
    const local = new Matrix4();
    const HEAD = hex('#FFB2B7'), TAIL = hex('#FF8A65');
    let frameNo = 0;
    let drawnOnce = false;

    function port(d, out) {
      // Where a cue leaves or meets a screen: the top centre of the screen, just in front of it.
      out.set(0, screenSize[d][1] / 2 - 0.02, DEV_FRONT + 0.06);
      return dev[d].localToWorld(out);
    }

    function draw(f) {
      if (needsLayout && !doLayout()) return false;
      const t = f.t;
      if (firstT < 0) firstT = t;
      const dt = lastT < 0 ? 0 : Math.min(0.1, Math.max(0, t - lastT));
      lastT = t;
      const p = Math.min(1, Math.max(0, f.scroll));

      // Camera: the entrance framing, then the scroll dolly toward the play hole.
      applyView(ease(Math.min(1, (t - firstT) / ENTRANCE)));
      const lam = p * DOLLY;
      camera.position.set(fit.cx + (holeW.x - fit.cx) * lam, fit.cy + (holeW.y - fit.cy) * lam, fit.z + (holeW.z - fit.z) * lam);
      camera.updateMatrixWorld();

      // Pointer parallax (fine) or idle sway (touch); the badge's own idle sway.
      const k = 1 - Math.exp(-6 * dt);
      if (fine) {
        yaw += (tx * 0.12 - yaw) * k;
        pitch += (ty * 0.06 - pitch) * k;
        bYaw += (tx * 0.14 - bYaw) * k;
        bPitch += (ty * 0.07 - bPitch) * k;
      } else {
        yaw = ((3 * Math.PI) / 180) * Math.sin((TAU * t) / 14);
      }
      root.rotation.set(pitch, yaw, 0);
      badgeG.position.copy(bL);
      badgeG.rotation.set(-0.08 + bPitch, bYaw, ((2 * Math.PI) / 180) * Math.sin((TAU * t) / 12));

      // Films, devices.
      let room = 0;
      for (let d = 0; d < 4; d++) {
        if (f.active[d]) {
          room = f.media[d] - f.offset[d];
          break;
        }
      }
      shared.uMedia.value = room;
      const spread = 1 + 0.3 * p;
      const uDev = bezelMat.uniforms.uDev.value, uAl = bezelMat.uniforms.uAlpha.value;
      let ns = 0;
      for (let d = 0; d < 4; d++) {
        const r = rest[d];
        const g = dev[d];
        if (!r) {
          alpha[d] = 0;
          uAl[d] = 0;
          continue;
        }
        const e = f.enter[d];
        const a = e * (1 - 0.6 * p);
        alpha[d] = a;
        hov[d] += ((hover === d ? 1 : 0) - hov[d]) * k;
        if (hov[d] < 0.002) hov[d] = 0;
        // Landing: from z -4, scale 0.85 and opacity 0. Scrolling: spread x 1 -> 1.3, fade to 0.4.
        g.position.set(bL.x + (r[0] - bL.x) * spread, bL.y + (r[1] - bL.y) * spread, r[2] - 4 * (1 - e) + 0.15 * hov[d]);
        g.rotation.set(0, r[3], r[4]);
        g.scale.setScalar(r[5] * (0.85 + 0.15 * e));
        g.updateMatrix();
        uDev[d].copy(g.matrix);
        uAl[d] = a;
        if (a <= 0.003) continue;
        m4.multiplyMatrices(g.matrix, screenLocal[d]);
        screens.setMatrixAt(ns, m4);
        const o = ns * 4, sa = scrA.array, sb = scrB.array, sc = scrC.array;
        sa[o] = f.offset[d];
        sa[o + 1] = f.paused[d];
        sa[o + 2] = f.glyph[d];
        sa[o + 3] = f.glyphT[d];
        sb[o] = f.flash[d];
        sb[o + 1] = f.flashFrom[d];
        sb[o + 2] = hov[d];
        sb[o + 3] = f.press[d];
        sc[o] = a;
        sc[o + 1] = screenSize[d][0] / screenSize[d][1];
        sc[o + 2] = KIT[d].sr / screenSize[d][1];
        ns++;
      }
      screens.count = ns;
      screens.visible = ns > 0;
      if (ns) {
        screens.instanceMatrix.needsUpdate = true;
        scrA.needsUpdate = true;
        scrB.needsUpdate = true;
        scrC.needsUpdate = true;
      }

      // The room: the dot Beats, the glow follows it, the ring leaves it.
      dot.scale.set(f.dotScale, f.dotScale, 1);
      glowMat.opacity = f.glow;
      ring.visible = f.ring >= 0;
      if (ring.visible) {
        const R = f.ringRadius * 1.6;
        ringMat.uniforms.uRadius.value = R;
        ringMat.uniforms.uHalf.value = R + 0.12;
        ringMat.uniforms.uAlpha.value = f.ringAlpha;
      }
      dustMat.uniforms.uTime.value = t;
      scene.updateMatrixWorld();

      // Labels: always from 768; below it only the presser's, for 1.2 s; and the hovered one.
      let n = 0;
      for (let d = 0; d < 4; d++) {
        if (!rest[d] || alpha[d] <= 0.01) continue;
        let la = showLabels ? 1 : 0;
        const q = f.label[d];
        if (!showLabels && q >= 0) la = q < 0.15 ? q / 0.15 : q > 0.8 ? (1 - q) / 0.2 : 1;
        la = Math.max(la, hov[d]) * alpha[d];
        if (la <= 0.01) continue;
        // In the pivot group's space, so parallax and sway move them without new instance data.
        v2.set(0, labelY[d], DEV_FRONT).applyMatrix4(dev[d].matrix);
        v2.x += labelShift[d];
        const s = 0.85 + 0.15 * f.enter[d];
        writeBillboard(labels, n, v2, labelSize[d][0] * s, labelSize[d][1] * s);
        labelRect.array.set(A.labels[d].uv, n * 4);
        labelCol.array[n * 4 + 3] = la;
        n++;
      }
      labels.count = n;
      labels.visible = n > 0;
      if (n && changed(labels.instanceMatrix.array, labelRect.array, labelCol.array, n)) {
        labels.instanceMatrix.needsUpdate = true;
        labelRect.needsUpdate = true;
        labelCol.needsUpdate = true;
      }

      // Arrival ripples.
      n = 0;
      for (let d = 0; d < 4; d++) {
        if (!rest[d] || f.ripple[d] < 0 || alpha[d] <= 0.01) continue;
        const R0 = Math.max(screenSize[d][0], screenSize[d][1]) * 0.42;
        const Q = 1.6 * R0 + 0.08;
        local.makeScale(Q * 2, Q * 2, 1).setPosition(0, 0, DEV_FRONT + 0.012);
        m4.multiplyMatrices(dev[d].matrixWorld, local);
        ripples.setMatrixAt(n, m4);
        ripT.array[n * 3] = f.ripple[d];
        ripT.array[n * 3 + 1] = R0 / Q;
        ripT.array[n * 3 + 2] = 0.035 / Q;
        n++;
      }
      ripples.count = n;
      ripples.visible = n > 0;
      if (n) {
        ripples.instanceMatrix.needsUpdate = true;
        ripT.needsUpdate = true;
      }

      // Cues: screen -> badge -> every other screen, each on a curve lifted toward the camera.
      n = 0;
      if (f.flights) {
        dotW.set(DOT_X, DOT_Y, FRONT + 0.02);
        badgeG.localToWorld(dotW);
        const per = Math.min(16, Math.floor(MAXQ / f.flights));
        for (let j = 0; j < f.flights; j++) {
          const from = f.flightFrom[j], to = f.flightTo[j];
          const other = from === ROOM ? to : from;
          if (other < 0 || !rest[other]) continue;
          port(other, from === ROOM ? pB : pA);
          if (from === ROOM) pA.copy(dotW);
          else pB.copy(dotW);
          curve.v0.copy(pA);
          curve.v2.copy(pB);
          curve.v1.addVectors(pA, pB).multiplyScalar(0.5);
          v3.copy(camera.position).sub(curve.v1).normalize().multiplyScalar(1.2);
          curve.v1.add(v3);
          const pe = f.flightP[j];
          const glyph = f.flightGlyph[j];
          // The tail, oldest first, so the head draws last.
          for (let i = per - 1; i >= 1 && n < MAXQ; i--) {
            const q = pe - i * 0.022;
            if (q <= 0) continue;
            curve.getPoint(q, v2);
            const u = i / per;
            const sz = 0.13 * (1 - 0.6 * u);
            writeBillboard(cues, n, v2, sz * 2, sz * 2);
            const o = n * 4;
            cueCol.array[o] = HEAD[0] + (TAIL[0] - HEAD[0]) * u;
            cueCol.array[o + 1] = HEAD[1] + (TAIL[1] - HEAD[1]) * u;
            cueCol.array[o + 2] = HEAD[2] + (TAIL[2] - HEAD[2]) * u;
            cueCol.array[o + 3] = -0.85 * (1 - u); // negative: additive tail
            cueRect.array.set(A.cells[0], o);
            n++;
          }
          if (n >= MAXQ) break;
          curve.getPoint(pe, v2);
          const o = n * 4;
          if (glyph === SEEK) {
            const hgt = 0.3;
            writeBillboard(cues, n, v2, hgt * A.capsule.aspect, hgt);
            cueRect.array.set(A.capsule.uv, o);
          } else {
            const r = 0.19 * (CELL / 2 / CELL_R);
            writeBillboard(cues, n, v2, r * 2, r * 2);
            cueRect.array.set(A.cells[glyph], o);
          }
          cueCol.array[o + 3] = 1;
          n++;
        }
      }
      cues.count = n;
      cues.visible = n > 0;
      if (n) {
        cues.instanceMatrix.needsUpdate = true;
        cueCol.needsUpdate = true;
        cueRect.needsUpdate = true;
      }

      renderer.render(scene, camera);
      frameNo++;
      if (!drawnOnce) {
        drawnOnce = true;
        resolveReady();
      }
      return true;
    }

    // The label instance data last uploaded: skip the upload when nothing moved.
    const lastM = new Float32Array(64), lastR = new Float32Array(16), lastC = new Float32Array(16);
    let lastN = -1;
    function changed(m, r, c, n) {
      let diff = n !== lastN;
      for (let i = 0; i < n * 16 && !diff; i++) diff = m[i] !== lastM[i];
      for (let i = 0; i < n * 4 && !diff; i++) diff = r[i] !== lastR[i] || c[i] !== lastC[i];
      if (diff) {
        lastN = n;
        lastM.set(m.subarray(0, 64));
        lastR.set(r.subarray(0, 16));
        lastC.set(c.subarray(0, 16));
      }
      return diff;
    }

    function writeBillboard(mesh, i, pos, sx, sy) {
      const a = mesh.instanceMatrix.array;
      const o = i * 16;
      a[o] = sx;
      a[o + 5] = sy;
      a[o + 10] = 1;
      a[o + 15] = 1;
      a[o + 12] = pos.x;
      a[o + 13] = pos.y;
      a[o + 14] = pos.z;
    }

    // ---- slice 3: compile every program and upload textures before the first visible frame ------
    await host.idle();
    if (disposed) throw new Error('disposed');
    doLayout();
    poseRest();
    applyView(1);
    for (const t of [badgeCap, deviceCap, A.texture, glowTex, shadowTex]) renderer.initTexture(t);
    if (renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(scene, camera);
    else renderer.compile(scene, camera);
    if (disposed) throw new Error('disposed');

    // ---- the loop, the guard, parking ------------------------------------------------------------
    let resolveReady;
    const ready = new Promise((r) => (resolveReady = r));
    let looping = false, parked = false, parkY = 0;
    let lastTick = -1, lastDraw = -1e9;
    // Runtime guard: rAF deltas over a rolling 2 s window.
    const GN = 512;
    const gT = new Float64Array(GN), gD = new Float32Array(GN), gS = new Float32Array(GN);
    let gHead = 0, gCount = 0, gSince = -1, gCheck = 0, level = 0;
    // The guard only counts while the tab has focus (kept from events, not asked every tick).
    let focused = document.hasFocus();
    const onFocus = () => (focused = true);
    const onBlur = () => {
      focused = false;
      guardReset();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);

    function guardReset() {
      gCount = 0;
      gSince = -1;
    }
    function guard(now, delta) {
      if (level >= 3 || firstT < 0 || lastT - firstT < ENTRANCE + 2) return;
      if (document.hidden || !focused || delta > 250) {
        guardReset();
        return;
      }
      if (gSince < 0) gSince = now;
      gT[gHead] = now;
      gD[gHead] = delta;
      gHead = (gHead + 1) % GN;
      if (gCount < GN) gCount++;
      if (now - gSince < 2000 || now - gCheck < 250) return;
      gCheck = now;
      let m = 0;
      for (let i = 0; i < gCount; i++) {
        const j = (gHead - 1 - i + GN) % GN;
        if (now - gT[j] > 2000) break;
        gS[m++] = gD[j];
      }
      const win = gS.subarray(0, m);
      win.sort();
      const p90 = win[Math.min(m - 1, Math.floor(m * 0.9))];
      if (p90 > 20) stepDown();
    }
    function stepDown() {
      guardReset();
      const floor = W >= 2560 ? 0.75 : Math.min(1, window.devicePixelRatio || 1);
      if (level === 0 && renderer.getPixelRatio() > floor + 1e-3) {
        // 1. pixel ratio -0.25, down to the floor
        prDrops++;
        renderer.setPixelRatio(Math.max(floor, renderer.getPixelRatio() - 0.25));
        dustMat.uniforms.uScale.value = (H * renderer.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360));
      } else if (level <= 1) {
        // 2. drop dust, grain and glow
        level = 2;
        dust.visible = false;
        glow.visible = false;
        shared.uGrain.value = 0;
      } else {
        // 3. hand over to T1 (hero.js disposes this view); never stepped back up
        level = 3;
        stopLoop();
        host.fallback('guard');
        return;
      }
      if (level === 0 && renderer.getPixelRatio() <= floor + 1e-3) level = 1;
      canvas.dataset.guard = String(level) + ':' + renderer.getPixelRatio().toFixed(2);
    }

    function tick(now) {
      if (disposed) return;
      const delta = lastTick < 0 ? 0 : now - lastTick;
      lastTick = now;
      if (delta) guard(now, delta);
      if (disposed || !looping) return; // the guard may just have handed over to T1
      // At most 60 fps (skip a tick under 15 ms), 30 fps at rest.
      if (now - lastDraw < (resting ? 29 : 15)) return;
      lastDraw = now;
      const f = host.step(now);
      if (f.scroll >= 1) {
        park();
        return;
      }
      draw(f);
    }

    function startLoop() {
      if (disposed || looping) return;
      looping = true;
      lastTick = -1;
      lastDraw = -1e9;
      guardReset();
      renderer.setAnimationLoop(tick);
    }
    function stopLoop() {
      looping = false;
      if (renderer) renderer.setAnimationLoop(null);
    }
    // Scrolled fully past the hero: no rAF at all until the page scrolls back up.
    function onScrollBack() {
      if (window.scrollY < parkY) {
        unpark();
        startLoop();
      }
    }
    function park() {
      stopLoop();
      if (parked) return;
      parked = true;
      parkY = window.scrollY;
      window.addEventListener('scroll', onScrollBack, { passive: true });
    }
    function unpark() {
      if (!parked) return;
      parked = false;
      window.removeEventListener('scroll', onScrollBack);
    }

    function onLost() {
      lost = true;
      stopLoop();
      host.fallback('contextlost');
    }
    canvas.addEventListener('webglcontextlost', onLost);

    const ro = new ResizeObserver(() => {
      needsLayout = true;
      if (!looping) redraw();
    });
    ro.observe(stage);

    function redraw() {
      // While stopped: draw the current frame again (after a resize), without advancing time.
      if (disposed || looping || !drawnOnce) return;
      draw(host.frame);
    }

    function onLeave() {
      tx = ty = 0;
      hover = -1;
    }
    stage.addEventListener('pointerleave', onLeave);

    // Raycast against the screens' planes (no triangles needed), at most once per frame.
    const ro3 = new Vector3(), rd3 = new Vector3();
    let hitFrame = -1, hitX = NaN, hitY = NaN, hitLast = -1;
    function hitTest(clientX, clientY) {
      if (disposed) return -1;
      if (hitFrame === frameNo && clientX === hitX && clientY === hitY) return hitLast;
      const rc = canvas.getBoundingClientRect();
      if (!rc.width || !rc.height) return -1;
      v.set(((clientX - rc.left) / rc.width) * 2 - 1, -((clientY - rc.top) / rc.height) * 2 + 1, 0.5).unproject(camera);
      let best = -1, bestT = Infinity;
      for (let d = 0; d < 4; d++) {
        if (!rest[d] || alpha[d] < 0.3) continue;
        m4b.copy(dev[d].matrixWorld).invert();
        ro3.copy(camera.position).applyMatrix4(m4b);
        rd3.copy(v).applyMatrix4(m4b).sub(ro3);
        if (Math.abs(rd3.z) < 1e-9) continue;
        const s = (DEV_FRONT - ro3.z) / rd3.z;
        if (s <= 0) continue;
        const x = ro3.x + rd3.x * s, y = ro3.y + rd3.y * s;
        const bb = boxes[d];
        if (x < bb.min.x - 0.08 || x > bb.max.x + 0.08 || y < bb.min.y - 0.08 || y > bb.max.y + 0.08) continue;
        if (s < bestT) {
          bestT = s;
          best = d;
        }
      }
      hitFrame = frameNo;
      hitX = clientX;
      hitY = clientY;
      hitLast = best;
      if (fine) hover = best;
      return best;
    }

    return {
      canvas,
      ready,
      start() {
        unpark();
        startLoop();
      },
      stop() {
        unpark();
        stopLoop();
      },
      setRest(on) {
        resting = !!on;
      },
      setPointer(px, py) {
        tx = Math.max(-1, Math.min(1, px));
        ty = Math.max(-1, Math.min(1, py));
      },
      hitTest,
      layout() {
        needsLayout = true;
        if (!looping) redraw();
      },
      renderOnce() {
        if (disposed) return;
        draw(host.step(performance.now()));
      },
      dispose() {
        if (disposed) return;
        ro.disconnect();
        unpark();
        canvas.removeEventListener('webglcontextlost', onLost);
        stage.removeEventListener('pointerleave', onLeave);
        window.removeEventListener('focus', onFocus);
        window.removeEventListener('blur', onBlur);
        labels.dispose();
        cues.dispose();
        screens.dispose();
        ripples.dispose();
        teardown();
      },
    };
  } catch (err) {
    teardown();
    throw err;
  }
}

function boxCircle(x0, y0, x1, y1, cx, cy, r) {
  const dx = cx < x0 ? x0 - cx : cx > x1 ? cx - x1 : 0;
  const dy = cy < y0 ? y0 - cy : cy > y1 ? cy - y1 : 0;
  return dx * dx + dy * dy < r * r;
}
