# Shared sync test vectors (C-11.22)

Language-neutral scenarios for the sync maths of wiki [docs](https://github.com/Sriharan-S/kino-enhanced/wiki/docs)
§14 and §22 and wiki Reference-Sync. Every client runs every file in its own CI and must match it; the theatre runs
the anchor files. If the engines agree on the vectors, a cross-platform test measures the network and the session, not
the maths. The design is in `testing/CROSS-PLATFORM.md` §7.

Changing a vector changes behaviour: update wiki Reference-Sync (and the spec, if a rule changes) in the same change,
and every engine. Changes in this folder don't deploy the theatres (`.github/workflows/ci.yml`, "What changed").

## Files

`<kind>/<name>.json`, one scenario each; `id` is that path without `.json`. 47 vectors today:

| Kind | Count | What |
|---|---|---|
| `engine` | 33 | The sync engine (`SyncEngine`) driving a scripted player |
| `clock` | 7 | `ClockSync`: sample, commit, pending RTT, discard; the RTT-jump rule |
| `status` | 5 | `StatusReporter`: zone → reported status, with its delays |
| `anchor` | 2 | `expectedAt` (every client and the theatre); the theatre's start lead, play, pause, seek, load |

`generate.mjs` writes them; `theatre.mjs` runs the anchor files against `theatre/src/anchor.ts`.

## Format

```text
{
  "format": "kino-sync-vector", "version": 1,
  "id": "engine/late-start-correction",
  "title": "…", "spec": ["§14.5", …],      // what it pins
  "kind": "engine" | "clock" | "status" | "anchor",
  "tolerance": 0.000001,                   // absolute, for every number compared
  "notes": "…",                            // optional
  … kind-specific fields, then "steps": [ … ]   // each step has "expect" unless it has no output
}
```

### `engine`

| Field | Meaning |
|---|---|
| `settings` | `"default"` or `"youtube"`: the engine's shared settings instance (`DEFAULT_SETTINGS` / `SyncSettings.Default`, `YOUTUBE_SETTINGS` / `SyncSettings.YouTube`) |
| `overrides` | Optional: settings changed from that base, in the web's key names (below). With overrides the engine gets a new settings object |
| `engine` | Initial `enabled`, `requireLoadedItem`, `loadedItemId` (string or `null`), `personalOffsetMs` |
| `player` | What the fake player reports at first: `position` (s, `null` for nothing loaded, or the string `"NaN"`), `duration` (s or `null`), `paused`, `buffering` |

Each step:

| Field | Meaning |
|---|---|
| `t`, `theatre` | Local and theatre time in ms for this step and its commands: the engine's `localNow()` and `theatreNow()` return them |
| `player` | Optional: the fields of `player` that change before this step |
| `do` | `anchor` (apply `anchor`: `itemId`, `state`, `position`, `rate`, `at`, `seq`), `tick` (with `dt` in s), `set` (with `set`: any of the `engine` fields, or `settings` with optional `overrides`), `fire` (run the scheduled start) |
| `expect.zone`, `.drift`, `.rate`, `.seekLatency` | The engine's status after the step (absent after `fire`). Read the status even when the engine is disabled or ignored the anchor: it is then the previous one |
| `expect.commands` | The player calls the step made, in order: `{"seek": s}`, `{"setPaused": b}`, `{"setSpeed": r}`, `{"schedule": ms}` |

Override keys and their names elsewhere (only those vectors use need to be supported; an unknown key fails):

| Web (vectors) | Windows (`SyncSettings`) | Android (`SyncSettings`) |
|---|---|---|
| `enterCorrection`, `exitCorrection`, `hardSeek`, `pausedSeekTolerance`, `initialSeekLatency`, `maxDeviation`, `slewPerSecond`, `gain`, `minRateStep`, `driftWindow` | PascalCase of the same | the same |
| `tickMs`, `settleMs`, `minHardSeekIntervalMs` | `Tick`, `Settle`, `MinHardSeekInterval` (`TimeSpan`) | `tick`, `settle`, `minHardSeekInterval` (`Duration`) |
| `stuckSeekMs` | `StuckSeek` (`TimeSpan`) | `stuckSeekMs` |

### `clock`

`ClockSync` with a local clock that isn't used. Steps:

- `{"do": "sample", "t0", "ts", "t1"}`: `addSample(t0, ts, t1)`. No `expect`.
- `{"do": "commit", "expect": {"ok", "offset", "rttMs", "isSynced"}}`: `commit()` returns `ok`; then the clock's fields.
- `{"do": "pending", "expect": {"pendingRttMs"}}`.
- `{"do": "discard"}`: `discardSamples()`. No `expect`.
- `{"do": "rttJumped", "round", "committed", "expect": true | false}`: the static rule; `committed: null` is NaN (never
  committed).

### `status`

A new `StatusReporter`; each step is `{"now", "zone", "mismatch", "drift"?, "expect"}`: `update(zone, mismatch, now,
drift)` returns `expect` (`"sync"`, `"catching"`, `"buffering"`, `"mismatch"`, `"waiting"`, `"nofile"`, or `null`
for nothing to send). A step without `drift` calls `update` without it (the default, +∞).

### `anchor`

`{"do": "expectedAt", "anchor", "now", "expect"}` for every client (`expectedAt` / `Anchor.ExpectedAt`) and the theatre
(`expectedPosition`). The theatre also runs `{"do": "startLead", "maxRttMs"}`, `{"do": "play", "anchor", "now",
"lead"}`, `{"do": "pause", "anchor", "now"}`, `{"do": "seek", "anchor", "to", "now", "lead"}` and `{"do": "load",
"anchor", "itemId", "now"}`, whose `expect` is a number or the new anchor; clients skip those.

## Runner rules

- **The fake player.** Its state starts as `player`; each step's `player` fields overwrite it. The engine's commands
  change it for the rest of the step and after: `setPaused(b)` sets `paused`, `seek(s)` sets `position`; `setSpeed` is
  only recorded. Each step's command list starts empty.
- **The scheduler.** `schedule(delay, action)` records `{"schedule": delay}` and keeps the action; a `fire` step runs
  every kept action in order and forgets them.
- **Settings by name** map to the shared instances, so `set` with the settings already in use is a no-op (the engines
  compare by reference), as in the apps.
- **Comparison.** Zones by name, using the web's (Windows and Android lower-case the first letter of their enum
  names: `InSync` → `inSync`, `NoFile` → `noFile`). Commands by name, count and order. Booleans, strings and `null`
  exactly. Numbers within `tolerance` (1e-6 everywhere today; the expected values are rounded to 1e-9). `NaN` is
  `null` in `expect` (e.g. `rttMs` before any commit).
- **Inputs are exact.** Positions are rounded to 1e-6 when recorded and the engines read them as written, so every
  engine takes the same branches. Avoid inputs that sit on a threshold unless they are exact in binary (the
  0.25 s boundary in `engine/dead-zone-boundary` uses quarter seconds).
- **A missing folder fails** in CI (and wherever `KINO_PROTOCOL_DIR` is set), as the contract tests do; elsewhere, with
  no sibling checkout, the runner skips.

Where each engine runs them:

| Engine | Runner | Finds the folder |
|---|---|---|
| Web | `test/syncVectors.test.ts` (Vitest, one test per vector) | `KINO_PROTOCOL_DIR`, else `../kino/protocol` or `../kino-enhanced/protocol` |
| Windows | `tests/Kino.Core.Tests/SyncVectorTests.cs` (xUnit theory over the files) | the same, through `ProtocolTests.ProtocolSubDir("sync-vectors")` |
| Android | `core/src/test/kotlin/me/sriharan/kino/core/sync/SyncVectorTest.kt` (parameterised JUnit) | the same, through `ProtocolTest.protocolDir()` |
| Theatre | `protocol/sync-vectors/theatre.mjs` (the kino CI's protocol job) | this folder |

## Adding or changing a vector

1. Add a scenario to `generate.mjs` (or change one). Scenarios are closed-loop: a player model plays at the speed the
   engine set and freezes for its `seekLatency` after a seek; `hold(n, drift)` keeps it at a fixed drift instead
   (open loop); `tick(n, { before })` nudges it. Every step then records what the player reports, so any engine can
   replay it without the model.
2. Run `node protocol/sync-vectors/generate.mjs` with the web repo next to this one (or `KINO_WEB_DIR`) and its
   `node_modules` installed. It bundles `src/core/sync.ts` with the web's esbuild, and loads `theatre/src/anchor.ts`
   for the theatre's steps (Node 24 or later). `--check` compares with the files on disk instead.
3. **Read the output** against the spec and wiki Reference-Sync, step by step: the generator records what the web
   engine does, not what the spec says. Write down any disagreement (wiki Reference-Sync §19 and §20).
4. Run every engine's tests. Commit the vector and any engine fix together, per repo.

## Rules the vectors decided (2026-12-09)

- **A non-finite position** (`NaN`, ±∞) counts as none: `idle`, and the item gate doesn't pause a player with no
  position (`engine/nan-position`). Before, C# threw in the rate controller, and JavaScript and Kotlin carried `NaN`
  into the deviation.
- **`dt` is clamped to 0–1 s by the engine** (a negative or non-finite one counts as 0), as the sessions already pass
  it (`engine/dt-range`). Before, C# and Kotlin threw on a negative `dt` and the web moved the rate the wrong way.
- **Equal RTTs keep their arrival order** when the best 3 samples are picked (a stable sort, `clock/rtt-ties`).
- Pinned as they are, though wiki Reference-Sync §20 lists them as possible bugs: YouTube's initial seek latency
  (0.5 s) isn't applied when the settings switch to YouTube (`engine/settings-switch`); the engine keeps the seek
  latency it learned with another player.
