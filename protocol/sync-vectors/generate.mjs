// Writes the shared sync test vectors (C-11.22) from the scenarios below, recording each with the web engine
// (kino-enhanced-web/src/core/sync.ts) and, for the theatre's anchor steps, theatre/src/anchor.ts. See README.md.
//
//   node protocol/sync-vectors/generate.mjs           write every vector (and delete none: stale files are reported)
//   node protocol/sync-vectors/generate.mjs --check   compare with the files on disk; exit 1 on any difference
//
// The web repo is found at KINO_WEB_DIR, else next to this repo (../kino-enhanced-web or ../kino-web). Its
// node_modules must be installed (the script bundles sync.ts with the web's esbuild).
//
// Scenarios are closed-loop: a simple player model plays at the speed the engine set, freezes for a seek latency after
// a seek, and is nudged by each scenario; every step records what the player then reports (open loop), so any engine
// can replay it without the model. Read every new vector's output before committing it: the generator records what the
// web engine does, not what the spec says.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..");
const check = process.argv.includes("--check");

// ---- Engines ---------------------------------------------------------------------------------------------------------

function webDir() {
  const env = process.env.KINO_WEB_DIR;
  if (env) return env;
  for (const name of ["kino-enhanced-web", "kino-web"]) {
    const p = resolve(repo, "..", name);
    if (existsSync(join(p, "src", "core", "sync.ts"))) return p;
  }
  throw new Error("The web repo wasn't found: check out kino-enhanced-web next to this repo, or set KINO_WEB_DIR.");
}

async function loadWeb() {
  const dir = webDir();
  const esbuild = createRequire(join(dir, "package.json"))("esbuild");
  const out = await esbuild.build({
    stdin: {
      contents: 'export * from "./sync"; export { expectedAt } from "./protocol";',
      resolveDir: join(dir, "src", "core"),
      loader: "ts",
    },
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
  });
  return import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));
}

const web = await loadWeb();
const theatre = await import(pathToFileURL(join(repo, "theatre", "src", "anchor.ts")).href);

// ---- The reference runner (the same rules every engine's runner follows, README "Runner rules") ---------------------

const NUM = (v) => (v === "NaN" ? NaN : v);
const r9 = (x) => (Number.isFinite(x) ? Math.round(x * 1e9) / 1e9 + 0 : null);

function settingsFor(name, overrides) {
  const base = name === "youtube" ? web.YOUTUBE_SETTINGS : name === "default" ? web.DEFAULT_SETTINGS : null;
  if (!base) throw new Error(`unknown settings ${name}`);
  if (!overrides) return base; // the shared instance: switching to the same one is a no-op in every engine
  for (const k of Object.keys(overrides)) if (!(k in base)) throw new Error(`unknown setting ${k}`);
  return { ...base, ...overrides };
}

class FakePlayer {
  constructor(p) {
    this.position = NUM(p.position);
    this.mediaDuration = p.duration;
    this.isPaused = p.paused;
    this.isBuffering = p.buffering;
    this.commands = [];
  }
  setPaused(b) {
    this.commands.push({ setPaused: b });
    this.isPaused = b;
  }
  seek(s) {
    this.commands.push({ seek: s });
    this.position = s;
  }
  setSpeed(r) {
    this.commands.push({ setSpeed: r });
  }
  apply(p) {
    if (!p) return;
    if ("position" in p) this.position = NUM(p.position);
    if ("duration" in p) this.mediaDuration = p.duration;
    if ("paused" in p) this.isPaused = p.paused;
    if ("buffering" in p) this.isBuffering = p.buffering;
  }
}

const roundCommands = (cs) => cs.map((c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === "number" ? r9(v) : v])));
const statusOf = (s) => ({ zone: s.zone, drift: r9(s.drift), rate: r9(s.rate), seekLatency: r9(s.seekLatency) });

function applySet(engine, set) {
  for (const [k, v] of Object.entries(set)) {
    if (k === "settings") engine.settings = settingsFor(v, set.overrides);
    else if (k === "overrides") continue;
    else if (["enabled", "requireLoadedItem", "loadedItemId", "personalOffsetMs"].includes(k)) engine[k] = v;
    else throw new Error(`unknown set field ${k}`);
  }
}

/** Runs an engine vector's steps and returns each step's expect. */
function runEngine(v) {
  const player = new FakePlayer(v.player);
  let t = 0,
    th = 0;
  const pending = [];
  const engine = new web.SyncEngine(
    player,
    () => th,
    () => t,
    settingsFor(v.settings, v.overrides),
    (delay, action) => {
      player.commands.push({ schedule: delay });
      pending.push(action);
    },
  );
  applySet(engine, v.engine);
  return v.steps.map((s) => {
    t = s.t;
    th = s.theatre;
    player.apply(s.player);
    player.commands = [];
    if (s.do === "anchor") engine.applyAnchor(s.anchor);
    else if (s.do === "tick") engine.tick(s.dt);
    else if (s.do === "set") applySet(engine, s.set);
    else if (s.do === "fire") for (const a of pending.splice(0)) a();
    else throw new Error(`unknown step ${s.do}`);
    const commands = roundCommands(player.commands);
    return s.do === "fire" ? { commands } : { ...statusOf(engine.status), commands };
  });
}

function runClock(v) {
  const clock = new web.ClockSync(() => 0);
  return v.steps.map((s) => {
    switch (s.do) {
      case "sample":
        clock.addSample(s.t0, s.ts, s.t1);
        return undefined;
      case "commit": {
        const ok = clock.commit();
        return { ok, offset: r9(clock.offset), rttMs: r9(clock.rttMs), isSynced: clock.isSynced };
      }
      case "pending":
        return { pendingRttMs: r9(clock.pendingRttMs) };
      case "discard":
        clock.discardSamples();
        return undefined;
      case "rttJumped":
        return web.rttJumped(s.round, s.committed ?? NaN);
      default:
        throw new Error(`unknown clock step ${s.do}`);
    }
  });
}

function runStatus(v) {
  const r = new web.StatusReporter();
  return v.steps.map((s) => r.update(s.zone, s.mismatch, s.now, "drift" in s ? s.drift : undefined));
}

function runAnchor(v) {
  return v.steps.map((s) => {
    switch (s.do) {
      case "expectedAt": {
        const w = web.expectedAt(s.anchor, s.now);
        const th = theatre.expectedPosition(s.anchor, s.now);
        if (w !== th) throw new Error(`${v.id}: web ${w} and theatre ${th} disagree`);
        return r9(w);
      }
      case "startLead":
        return r9(theatre.startLead(s.maxRttMs));
      case "play":
        return theatre.play(s.anchor, s.now, s.lead);
      case "pause":
        return theatre.pause(s.anchor, s.now);
      case "seek":
        return theatre.seek(s.anchor, s.to, s.now, s.lead);
      case "load":
        return theatre.load(s.anchor, s.itemId, s.now);
      default:
        throw new Error(`unknown anchor step ${s.do}`);
    }
  });
}

const RUNNERS = { engine: runEngine, clock: runClock, status: runStatus, anchor: runAnchor };

// ---- Scenario builders -------------------------------------------------------------------------------------------------

const r6 = (x) => (Number.isFinite(x) ? Math.round(x * 1e6) / 1e6 + 0 : x);
const vectors = [];

function header(id, title, spec, kind, rest = {}) {
  return { format: "kino-sync-vector", version: 1, id, title, spec, kind, tolerance: 1e-6, ...rest };
}

/** An engine scenario: a player model driven by the web engine, recorded step by step. */
class Scenario {
  constructor(id, title, spec, opts = {}) {
    this.v = header(id, title, spec, "engine", {
      ...(opts.notes ? { notes: opts.notes } : {}),
      settings: opts.settings ?? "default",
      ...(opts.overrides ? { overrides: opts.overrides } : {}),
      engine: { enabled: true, requireLoadedItem: false, loadedItemId: null, personalOffsetMs: 0, ...opts.engine },
      player: { position: 0, duration: null, paused: true, buffering: false, ...opts.player },
      steps: [],
    });
    this.t = 0;
    this.th = opts.theatre ?? 1_000_000;
    this.seq = 0;
    this.anchorValue = null;
    this.speed = 1;
    this.frozenUntil = -Infinity;
    this.seekLatency = opts.seekLatency ?? 0; // the model player's real seek latency (s)
    this.dueAt = [];
    const sc = this;
    // The model player: its fields are what the runner's fake reports; commands change them as the fake's do.
    this.p = {
      ...this.v.player,
      position: NUM(this.v.player.position),
      setPaused(b) {
        this.paused = b;
      },
      seek(s) {
        this.position = s;
        sc.frozenUntil = sc.t + sc.seekLatency * 1000;
      },
      setSpeed(r) {
        sc.speed = r;
      },
      get mediaDuration() {
        return this.duration;
      },
      get isPaused() {
        return this.paused;
      },
      get isBuffering() {
        return this.buffering;
      },
    };
    this.engine = new web.SyncEngine(
      this.p,
      () => this.th,
      () => this.t,
      settingsFor(this.v.settings, this.v.overrides),
      (delay, action) => this.dueAt.push({ t: this.t + delay, action }),
    );
    applySet(this.engine, this.v.engine);
    this.snap();
  }

  snap() {
    const { position, duration, paused, buffering } = this.p;
    this.seen = { position, duration, paused, buffering };
  }

  /** Moves both clocks on by ms, playing the model player meanwhile. */
  advance(ms) {
    const start = this.t;
    this.t += ms;
    this.th += ms;
    const p = this.p;
    if (p.paused || p.buffering || p.position === null || !Number.isFinite(p.position)) return;
    const playable = Math.max(0, this.t - Math.max(start, this.frozenUntil)) / 1000;
    p.position = r6(p.position + this.speed * playable);
    if (p.duration !== null && p.position >= p.duration) {
      p.position = p.duration;
      p.paused = true;
    }
  }

  push(step) {
    const diff = {};
    for (const k of ["position", "duration", "paused", "buffering"]) {
      const a = this.p[k],
        b = this.seen[k];
      if (!(a === b || (Number.isNaN(a) && Number.isNaN(b)))) diff[k] = Number.isNaN(a) ? "NaN" : a;
    }
    const s = { t: this.t, theatre: this.th, ...(Object.keys(diff).length ? { player: diff } : {}), ...step };
    this.v.steps.push(s);
    return s;
  }

  expected() {
    return web.expectedAt(this.anchorValue, this.th) + this.engine.personalOffsetMs / 1000;
  }

  /** A new anchor now; `lead` ms puts its start in the future, a negative one in the past (a late anchor). */
  anchor({ lead = 0, seq, ...fields } = {}) {
    this.seq = seq ?? this.seq + 1;
    const a = { itemId: "a", state: "playing", position: 0, rate: 1, at: this.th + lead, seq: this.seq, ...fields };
    this.push({ do: "anchor", anchor: a });
    this.engine.applyAnchor(a);
    if (a.seq >= (this.anchorValue?.seq ?? -1)) this.anchorValue = a;
    this.snap();
    return this;
  }

  /** n ticks of dt s. `before(p, i)` may change what the player reports before each one. */
  tick(n = 1, { dt = 0.25, ms = Math.round(dt * 1000), before } = {}) {
    for (let i = 0; i < n; i++) {
      this.advance(ms);
      before?.(this.p, i);
      if (typeof this.p.position === "number") this.p.position = r6(this.p.position);
      this.push({ do: "tick", dt });
      this.engine.tick(dt);
      this.snap();
    }
    return this;
  }

  /** n ticks with the player held `drift` s off the expected position (open loop: it ignores the speed). */
  hold(n, drift, opts = {}) {
    return this.tick(n, {
      ...opts,
      before: (p, i) => {
        opts.before?.(p, i);
        p.position = r6(this.expected() + drift);
      },
    });
  }

  /** Runs the scheduled start at its due time. */
  fire() {
    const due = this.dueAt.shift();
    if (!due) throw new Error(`${this.v.id}: nothing scheduled`);
    this.advance(due.t - this.t);
    this.push({ do: "fire" });
    due.action();
    this.snap();
    return this;
  }

  set(fields) {
    this.push({ do: "set", set: fields });
    applySet(this.engine, fields);
    this.snap();
    return this;
  }

  done() {
    vectors.push(this.v);
  }
}

const sc = (...a) => new Scenario(...a);

// ---- Engine scenarios ----------------------------------------------------------------------------------------------------

// The worked example of testing/CROSS-PLATFORM.md §7.4.
sc(
  "engine/late-start-correction",
  "A scheduled start, then a 0.4 s lag eased back by rate after settling",
  ["§14.5", "§14.6", "§14.7", "§14.8"],
  {
    engine: { requireLoadedItem: true, loadedItemId: "a" },
    player: { duration: 600 },
  },
)
  .anchor({ position: 10, lead: 200, seq: 5 })
  .fire()
  .hold(7, -0.4)
  .done();

sc("engine/dead-zone", "A steady 0.2 s lead stays in the dead zone: in sync at 1.00×, no command", ["§14.7"], {
  player: { position: 10.2, paused: false },
})
  .anchor({ position: 10 })
  .hold(12, 0.2)
  .done();

sc("engine/dead-zone-boundary", "Exactly 0.25 s behind starts correction (the entry threshold is inclusive)", ["§14.7"], {
  player: { position: 9.75, paused: false },
})
  .anchor({ position: 10 })
  .hold(9, -0.25)
  .done();

sc(
  "engine/hysteresis",
  "Correction starts at 0.3 s ahead, keeps going at 0.15 s, stops under 0.08 s and the rate eases back to exactly 1.00×",
  ["§14.7", "§14.8"],
  { player: { position: 10.3, paused: false } },
)
  .anchor({ position: 10 })
  .hold(9, 0.3)
  .hold(6, 0.15)
  .hold(16, 0.05)
  .done();

sc(
  "engine/rate-cap",
  "1.5 s behind: the rate ramps 0.125% per tick to the 5% cap and stays there; a file never stuck-seeks",
  ["§14.8", "§14.13"],
  { player: { position: 8.5, paused: false } },
)
  .anchor({ position: 10 })
  .hold(50, -1.5)
  .done();

sc("engine/rate-gain", "0.3 s ahead: the gain term (0.10 × 0.3 s) caps the slowdown at 0.97×", ["§14.8"], {
  player: { position: 10.3, paused: false },
})
  .anchor({ position: 10 })
  .hold(33, 0.3)
  .done();

sc(
  "engine/rate-brake-term",
  "With a high gain and cap the √(2·S·|d|) brake term is the limit: 0.5 s behind at S = 2%/s holds +14.14%",
  ["§14.8"],
  {
    overrides: { gain: 1, maxDeviation: 0.2, slewPerSecond: 0.02 },
    notes: "With the default settings the brake term is never the smallest of the three, so this vector overrides them.",
    player: { position: 9.5, paused: false },
  },
)
  .anchor({ position: 10 })
  .hold(38, -0.5)
  .done();

sc(
  "engine/min-rate-step",
  "60 ms ticks change the rate by 0.03% each: the player is told only every second tick (minimum step 0.05%)",
  ["§14.8", "§22"],
  { player: { position: 9.6, paused: false } },
)
  .anchor({ position: 10 })
  .hold(26, -0.4, { dt: 0.06 })
  .done();

sc(
  "engine/hard-seek-latency",
  "A late anchor 70 s away is a hard seek at once; landing 0.1 s behind teaches a seek latency of 0.4 s",
  ["§14.5", "§14.9"],
  { player: { position: 30, paused: false }, seekLatency: 0.4 },
)
  .anchor({ position: 100 })
  .tick(12)
  .done();

sc(
  "engine/hard-seek-throttle",
  "A player that jumps 60 s by itself is seeked back after the median catches it; a second jump within 5 s waits at 1.00×",
  ["§14.6", "§14.9"],
  { player: { position: 10, paused: false }, seekLatency: 0.2 },
)
  .anchor({ position: 10 })
  .tick(8)
  .tick(1, { before: (p) => (p.position += 60) })
  .tick(10)
  .tick(1, { before: (p) => (p.position += 60) })
  .tick(16)
  .done();

sc("engine/median-outlier", "One reading 5 s off is outvoted by the median of 5: nothing moves", ["§14.6"], {
  player: { position: 10, paused: false },
})
  .anchor({ position: 10 })
  .tick(8)
  .tick(1, { before: (p) => (p.position += 5) })
  .tick(1, { before: (p) => (p.position -= 5) })
  .tick(4)
  .done();

sc(
  "engine/late-anchor-small",
  "An anchor that arrives 100 ms after its start, 1.5 s from here: no seek, it settles and corrects by rate",
  ["§14.5", "§14.7"],
  { player: { position: 104, paused: false } },
)
  .anchor({ position: 104 })
  .tick(8)
  .anchor({ position: 107.4, lead: -100 })
  .tick(10)
  .done();

sc(
  "engine/back-to-back-seeks",
  "Two late seek anchors 1.5 s apart are both obeyed at once: a new anchor resets the hard-seek throttle",
  ["§14.5", "§14.9"],
  { player: { position: 104, paused: false }, seekLatency: 0.3 },
)
  .anchor({ position: 104 })
  .tick(8)
  .anchor({ position: 165.6, lead: -50 })
  .tick(6)
  .anchor({ position: 106.2, lead: -50 })
  .tick(8)
  .done();

sc(
  "engine/scheduled-start-far",
  "A start 600 ms away: hold paused at the start point, arm the timer only once it is 375 ms or less away",
  ["§14.5"],
  { player: { position: 0, paused: true } },
)
  .anchor({ position: 20, lead: 600 })
  .tick(1)
  .tick(1)
  .fire()
  .tick(8)
  .done();

sc(
  "engine/scheduled-start-superseded",
  "A pause before the scheduled start: the timer then does nothing (older anchor); its hold seek waits out the 500 ms paused-seek throttle",
  ["§14.5"],
  { player: { position: 0, paused: true } },
)
  .anchor({ position: 30, lead: 300 })
  .tick(1, { ms: 100, dt: 0.1 })
  .anchor({ state: "paused", position: 50 })
  .fire()
  .tick(2)
  .done();

sc(
  "engine/scheduled-start-offset",
  "With a +500 ms personal offset the wait for a start is at start + 0.5 s, and it then plays 0.5 s ahead of the timeline",
  ["§14.6", "§14.15"],
  { engine: { personalOffsetMs: 500 }, player: { position: 0, paused: true } },
)
  .anchor({ position: 10, lead: 200 })
  .fire()
  .tick(8)
  .done();

sc("engine/seek-clamped-at-zero", "A −2000 ms offset before a start at 1 s would seek to −1 s: seeks never go below 0", ["§14.15"], {
  engine: { personalOffsetMs: -2000 },
  player: { position: 5, paused: true },
})
  .anchor({ position: 1, lead: 200 })
  .done();

sc("engine/personal-offset", "A +500 ms offset: a player on the timeline is 0.5 s behind its target and speeds up", ["§14.6", "§14.15"], {
  engine: { personalOffsetMs: 500 },
  player: { position: 10, paused: false },
})
  .anchor({ position: 10 })
  .hold(9, -0.5)
  .done();

sc(
  "engine/paused-hold",
  "A paused anchor: pause and seek exactly to it; later exact seeks only past 0.05 s and at most every 500 ms",
  ["§14.7"],
  { player: { position: 12, paused: false } },
)
  .anchor({ state: "paused", position: 42.5 })
  .tick(1)
  .tick(1, { before: (p) => (p.position = 42.54) })
  .tick(1, { before: (p) => (p.position = 42.6) })
  .tick(1, { before: (p) => (p.position = 42.7) })
  .tick(2)
  .done();

sc(
  "engine/paused-offset",
  "A paused anchor ignores the personal offset: the player holds exactly at the anchor's position",
  ["§14.6", "§14.7"],
  { engine: { personalOffsetMs: 500 }, player: { position: 42.5, paused: true } },
)
  .anchor({ state: "paused", position: 42.5 })
  .tick(2)
  .tick(1, { before: (p) => (p.position = 43) })
  .tick(1)
  .done();

sc(
  "engine/buffering",
  "Buffering resets the rate to 1.00× and restarts the settle; correction then starts again from 1.00×",
  ["§14.6", "§14.10"],
  { player: { position: 9.5, paused: false } },
)
  .anchor({ position: 10 })
  .hold(10, -0.5)
  .hold(3, -0.5, { before: (p) => (p.buffering = true) })
  .hold(10, -0.5, { before: (p) => (p.buffering = false) })
  .done();

sc("engine/waiting-end", "A 20 s copy playing a longer timeline: at 0.25 s from its end it pauses and waits", ["§14.12"], {
  player: { position: 18, duration: 20, paused: false },
})
  .anchor({ position: 18 })
  .tick(10)
  .done();

sc(
  "engine/waiting-late-join",
  "Joining a timeline past the end of this 20 s copy: seek to 0.25 s before its end, pause and wait",
  ["§14.12"],
  { player: { position: 5, duration: 20, paused: false } },
)
  .anchor({ position: 30 })
  .tick(2)
  .done();

sc(
  "engine/no-file",
  "The anchor's item isn't loaded: nothing to pause while no file is open, the previous file is paused, then the right file starts",
  ["§14.12"],
  { engine: { requireLoadedItem: true, loadedItemId: "i0" }, player: { position: null, paused: false } },
)
  .anchor({ position: 5 })
  .tick(1, { before: (p) => (p.position = 3) })
  .tick(1)
  .set({ loadedItemId: "a" })
  .tick(1, { before: (p) => (p.position = 0) })
  .tick(8)
  .done();

sc(
  "engine/not-enabled",
  "Before the clock is synced the engine stores anchors but does nothing; enabled, the next tick obeys the jump",
  ["§14.3"],
  { engine: { enabled: false }, player: { position: 0, paused: false } },
)
  .anchor({ position: 100 })
  .tick(2)
  .set({ enabled: true })
  .tick(1)
  .done();

sc("engine/idle", "No anchor, or no position, is idle", ["§14"], { player: { position: null, paused: true } })
  .tick(1)
  .anchor({ position: 10 })
  .tick(1)
  .done();

sc(
  "engine/nan-position",
  "A player reporting NaN as its position counts as no position: idle, no command, even with the item gate",
  ["§14"],
  {
    engine: { requireLoadedItem: true, loadedItemId: "a" },
    notes: "Decided 2026-12-09 (C-11.22): a non-finite position is the same as none. Before, the engines differed.",
    player: { position: "NaN", paused: false },
  },
)
  .anchor({ position: 10 })
  .tick(2)
  .set({ loadedItemId: "b" })
  .tick(1)
  .set({ loadedItemId: "a" })
  .tick(1, { before: (p) => (p.position = 10.75) })
  .tick(2)
  .done();

sc("engine/stale-anchor", "An older seq is ignored; the same seq replaces the anchor quietly and the next ticks follow it", ["§14.4"], {
  player: { position: 10, paused: false },
})
  .anchor({ position: 10, seq: 5 })
  .tick(2)
  .anchor({ position: 99, seq: 4 })
  .anchor({ position: 20, seq: 5, lead: -500 })
  .tick(6)
  .done();

sc(
  "engine/settings-switch",
  "Switching to YouTube settings resets the rate to 1.00× and the drift window; the drift is then left alone (0.4 s)",
  ["§14.13"],
  {
    notes:
      "seekLatency stays 0.3 after the switch: YouTube's initial 0.5 s is never applied (wiki Reference-Sync §20.1). This vector pins today's behaviour; fixing that changes it.",
    player: { position: 9.6, paused: false },
  },
)
  .anchor({ position: 10 })
  .hold(10, -0.4)
  .set({ settings: "youtube" })
  .hold(4, -0.4)
  .set({ settings: "youtube" })
  .done();

sc(
  "engine/youtube-stuck-seek",
  "YouTube 0.9 s behind: no rate change ever, and after 6 s over 0.5 s one seek closes it (once, not a loop)",
  ["§14.13"],
  { settings: "youtube", player: { position: 19.1, paused: false }, seekLatency: 0.5 },
)
  .anchor({ position: 20 })
  .tick(48)
  .done();

sc("engine/youtube-zones", "YouTube: 0.4 s off is in sync; past 1.5 s is a hard seek", ["§14.13"], {
  settings: "youtube",
  player: { position: 9.6, paused: false },
  seekLatency: 0.5,
})
  .anchor({ position: 10 })
  .hold(8, -0.4)
  .tick(1, { before: (p) => (p.position -= 1.2) })
  .tick(9)
  .done();

sc("engine/dt-range", "dt is clamped to 0–1 s: a negative dt changes nothing, a 2 s one moves the rate by 1 s of slew", ["§14.8"], {
  notes: "Decided 2026-12-09 (C-11.22): the engine clamps dt itself. Before, C# and Kotlin threw on a negative dt.",
  player: { position: 9, paused: false },
})
  .anchor({ position: 10 })
  .hold(8, -1)
  .hold(1, -1, { dt: -0.25, ms: 250 })
  .hold(1, -1, { dt: 2, ms: 250 })
  .hold(1, -1)
  .done();

sc(
  "engine/paused-player",
  "The timeline plays but the player is paused: start it (no seek within 0.25 s); after a local pause 1 s back, seek and start",
  ["§14.11"],
  { player: { position: 10.1, paused: true }, seekLatency: 0.2 },
)
  .anchor({ position: 10 })
  .tick(8)
  .tick(1, {
    before: (p) => {
      p.paused = true;
      p.position -= 1;
    },
  })
  .tick(8)
  .done();

// ---- Clock scenarios -------------------------------------------------------------------------------------------------------

const clock = (id, title, spec, steps, extra = {}) => vectors.push({ ...header(id, title, spec, "clock", extra), steps });

{
  // Eight samples, every third congested on the way up (asymmetric): the best 3 by RTT give the true 5000 ms offset.
  const steps = [];
  const ups = [171, 22, 21, 173, 24, 20, 170, 23];
  const downs = [22, 21, 23, 20, 22, 24, 21, 20];
  let local = 0;
  for (let i = 0; i < 8; i++) {
    const t0 = local;
    steps.push({ do: "sample", t0, ts: t0 + ups[i] + 5000, t1: t0 + ups[i] + downs[i] });
    local += 100;
  }
  steps.push({ do: "pending" }, { do: "commit" }, { do: "pending" });
  clock("clock/lowest-rtt", "A burst of 8: the offset is the median of the 3 lowest-RTT samples, the RTT their median", ["§14.3"], steps);
}

clock(
  "clock/blend-or-replace",
  "The first commit replaces; a change of 100 ms or less blends 0.8·old + 0.2·new; more than 100 ms replaces",
  ["§14.3"],
  [
    { do: "commit" },
    { do: "sample", t0: 0, ts: 1000, t1: 0 },
    { do: "commit" },
    { do: "sample", t0: 0, ts: 1050, t1: 0 },
    { do: "commit" },
    { do: "sample", t0: 0, ts: 1105, t1: 0 },
    { do: "commit" },
    { do: "sample", t0: 0, ts: 1300, t1: 0 },
    { do: "commit" },
  ],
);

clock(
  "clock/few-samples",
  "Fewer than 3 samples: one is used as it is, two give their mean (median of an even count)",
  ["§14.3"],
  [
    { do: "sample", t0: 0, ts: 540, t1: 40 },
    { do: "commit" },
    { do: "sample", t0: 1000, ts: 1530, t1: 1030 },
    { do: "sample", t0: 2000, ts: 2575, t1: 2050 },
    { do: "pending" },
    { do: "commit" },
  ],
);

clock(
  "clock/rejected-samples",
  "Samples with a negative RTT or one over 10 s are dropped; a commit with none fails and changes nothing",
  ["§14.3"],
  [
    { do: "sample", t0: 100, ts: 5000, t1: 50 },
    { do: "sample", t0: 0, ts: 5000, t1: 10001 },
    { do: "pending" },
    { do: "commit" },
    { do: "sample", t0: 0, ts: 5000, t1: 10000 },
    { do: "commit" },
  ],
);

clock(
  "clock/pending-and-discard",
  "The pending RTT is the median of the best 3 collected; discarding drops them, and a commit then fails",
  ["§14.3"],
  [
    { do: "pending" },
    ...[90, 30, 70, 40].map((rtt) => ({ do: "sample", t0: 0, ts: 0, t1: rtt })),
    { do: "pending" },
    { do: "discard" },
    { do: "pending" },
    { do: "commit" },
  ],
);

clock(
  "clock/rtt-ties",
  "Equal RTTs keep their arrival order (a stable sort): the first 3 of 4 are the best",
  ["§14.3"],
  [...[1000, 1010, 1020, 1030].map((ts) => ({ do: "sample", t0: 0, ts, t1: 20 })), { do: "commit" }],
);

clock(
  "clock/rtt-jump",
  "An RTT jump is a round over 1.5 × the committed RTT and at least 20 ms more (C-11.4)",
  ["§14.3"],
  [
    [80, 50],
    [75, 50],
    [74, 50],
    [19, 10],
    [31, 10],
    [30, 10],
    [80, 0],
    [80, null],
  ].map(([round, committed]) => ({ do: "rttJumped", round, committed })),
  { notes: "committed null is a clock that never committed (NaN)." },
);

// ---- Status scenarios ------------------------------------------------------------------------------------------------------

/** segments: [zone, seconds, { mismatch, drift }] at 250 ms ticks. */
function status(id, title, spec, segments, extra = {}) {
  const steps = [];
  let now = 0;
  for (const [zone, seconds, o = {}] of segments) {
    for (const end = now + seconds * 1000; now < end; now += 250)
      steps.push({ now, zone, mismatch: o.mismatch ?? false, ...("drift" in o ? { drift: o.drift } : {}) });
  }
  vectors.push({ ...header(id, title, spec, "status", extra), steps });
}

status(
  "status/catching-threshold",
  "Correcting under 0.5 s still reports sync; 0.5 s or more, or a seek, is catching",
  ["§12", "§22"],
  [
    ["correcting", 3, { drift: 0.14 }],
    ["correcting", 2, { drift: 0.5 }],
    ["inSync", 2, { drift: 0 }],
    ["seeking", 2, { drift: 0.1 }],
    ["correcting", 2, { drift: -0.49 }],
  ],
);

status("status/correcting-no-drift", "Correcting with the drift left out (the default, +∞) is catching", ["§12"], [["correcting", 2]], {
  notes: "Steps without drift call update without it.",
});

status(
  "status/buffering",
  "Buffering is reported only after 2 s, at once (no debounce); shorter buffering keeps the last status",
  ["§14.10", "§22"],
  [
    ["buffering", 1.5],
    ["inSync", 1, { drift: 0 }],
    ["buffering", 2.5],
    ["inSync", 1.5, { drift: 0 }],
  ],
);

status(
  "status/debounce",
  "A change must hold for 1 s; a flap resets it; transient zones keep the last status",
  ["§12", "§22"],
  [
    ["correcting", 0.5],
    ["inSync", 1, { drift: 0 }],
    ["correcting", 1.5],
    ["settling", 1, { drift: 0 }],
    ["starting", 0.5, { drift: 0 }],
    ["idle", 0.5, { drift: 0 }],
    ["inSync", 1.5, { drift: 0 }],
    ["paused", 1.5, { drift: 0 }],
  ],
);

status(
  "status/waiting-nofile-mismatch",
  "Mismatch outranks catching; waiting and no file outrank mismatch",
  ["§12", "§14.12"],
  [
    ["seeking", 1.5, { mismatch: true, drift: 4 }],
    ["waiting", 1.5, { mismatch: true, drift: 0 }],
    ["noFile", 1.5, { drift: 0 }],
    ["inSync", 1.5, { drift: 0 }],
  ],
);

// ---- Anchor scenarios ------------------------------------------------------------------------------------------------------

const A = (o) => ({ itemId: "a", state: "playing", position: 10, rate: 1, at: 1000, seq: 1, ...o });
vectors.push({
  ...header(
    "anchor/expected-at",
    "Expected position: the anchor's position until its start, then position + rate × elapsed",
    ["§14.4"],
    "anchor",
  ),
  steps: [
    { do: "expectedAt", anchor: A(), now: 500 },
    { do: "expectedAt", anchor: A(), now: 1000 },
    { do: "expectedAt", anchor: A(), now: 1001 },
    { do: "expectedAt", anchor: A(), now: 3000 },
    { do: "expectedAt", anchor: A({ rate: 0.5 }), now: 3000 },
    { do: "expectedAt", anchor: A({ state: "paused" }), now: 9000 },
    { do: "expectedAt", anchor: A({ position: 754.2, at: 1733000000000 }), now: 1733000123456 },
  ],
});
vectors.push({
  ...header(
    "anchor/theatre",
    "The theatre's anchor changes: the start lead's clamps, play, pause, seek and load",
    ["§14.4", "§14.5"],
    "anchor",
    {
      notes: "Only the theatre runs the steps other than expectedAt (protocol/sync-vectors/theatre.mjs).",
    },
  ),
  steps: [
    ...[0, 100, 200, 500, 1300, 1400, 5000].map((maxRttMs) => ({ do: "startLead", maxRttMs })),
    { do: "play", anchor: A({ state: "paused", position: 42, at: 900 }), now: 1000, lead: 250 },
    { do: "play", anchor: A(), now: 2000, lead: 250 },
    { do: "pause", anchor: A(), now: 3500 },
    { do: "pause", anchor: A({ state: "paused" }), now: 3500 },
    { do: "seek", anchor: A(), to: 120, now: 4000, lead: 300 },
    { do: "seek", anchor: A({ state: "paused" }), to: 120, now: 4000, lead: 300 },
    { do: "load", anchor: A(), itemId: "b", now: 5000 },
  ],
});

// ---- Fill in, write or check ------------------------------------------------------------------------------------------------

function fill(v) {
  const results = RUNNERS[v.kind](v);
  v.steps.forEach((s, i) => {
    delete s.expect;
    if (results[i] !== undefined) s.expect = results[i];
  });
  return v;
}

/** One key per line at the top, one step per line. */
function stringify(v) {
  const lines = Object.entries(v).map(([k, val]) =>
    k === "steps"
      ? `  "steps": [\n${val.map((s) => "    " + JSON.stringify(s)).join(",\n")}\n  ]`
      : `  ${JSON.stringify(k)}: ${JSON.stringify(val)}`,
  );
  return `{\n${lines.join(",\n")}\n}\n`;
}

let differ = 0;
const written = new Set();
for (const v of vectors) {
  fill(v);
  const file = join(here, ...v.id.split("/")) + ".json";
  written.add(file);
  const text = stringify(v);
  JSON.parse(text);
  const old = existsSync(file) ? readFileSync(file, "utf8").replace(/\r\n/g, "\n") : null;
  if (check) {
    if (old !== text) {
      console.log(`differs: ${v.id}`);
      differ++;
    }
  } else if (old !== text) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    console.log(`wrote ${v.id}`);
  }
}
for (const kind of Object.keys(RUNNERS)) {
  const d = join(here, kind);
  if (!existsSync(d)) continue;
  for (const f of readdirSync(d)) {
    if (f.endsWith(".json") && !written.has(join(d, f))) {
      console.log(`not generated (stale?): ${kind}/${f}`);
      differ += check ? 1 : 0;
    }
  }
}
console.log(`${vectors.length} vectors${check ? (differ ? `, ${differ} differ` : ", all match") : ""}`);
process.exit(differ ? 1 : 0);
