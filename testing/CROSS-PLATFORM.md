# Cross-platform test plan (C-21.7)

All Kino clients speak one protocol, so any mix of them must work in one screen (spec §21). This page is the plan
and matrix (C-21.7.1): what is already tested automatically, what each scenario (C-21.7.2 to C-21.7.9) checks and how,
how a CI job can run every platform's own core in one screen without a desktop or a phone, and the shared sync test
vectors (C-11.22) that the engines need first. Results are recorded at the end (§5).

Spec sections (§n) are in the [wiki spec](https://github.com/Sriharan-S/kino-enhanced/wiki/docs); the behaviour rules
per area are the wiki's `Reference-*` pages. Written 2026-12-09 from the code of the theatre, Windows 0.4.0, the web
client (main) and Android 0.4.0. Linux is on hold and has no column.

## Contents

1. [Dimensions](#1-dimensions)
2. [What is automated today](#2-what-is-automated-today)
3. [Matrix](#3-matrix)
4. [Scenarios](#4-scenarios)
5. [Results](#5-results)
6. [Automation design: one CI job, every platform's core](#6-automation-design-one-ci-job-every-platforms-core)
7. [Shared sync test vectors (C-11.22)](#7-shared-sync-test-vectors-c-1122)
8. [Findings and open questions](#8-findings-and-open-questions)

---

## 1. Dimensions

| Dimension | Values | How much of it |
|---|---|---|
| Host platform | Windows, web, Android | Each scenario at least once with the host on each platform |
| Viewer platforms | Windows, web, Android, and a second viewer on the host's platform | Every host run has a viewer on each other platform |
| Browsers | Chrome, Edge, Firefox, Safari (macOS), Safari (iOS) | Chrome every time; each other browser once per scenario as a viewer, and once as host for C-21.7.2 |
| Networks | Same LAN; different networks; one viewer on mobile data | C-21.7.2 and C-21.7.8 on all three; the others on the same LAN |
| Theatres | Aurora, Nova (`directory/public/servers.json`), and a local `wrangler dev` for automation | C-21.7.2 on both live theatres; the others on either |

With bots (§6) the host × viewer combinations are cheap, so the CI job runs all of them; by hand, the minimum is one
run per host platform.

**Measuring by hand.** Devices that aren't on one PC can't compare positions in software. Use a test clip with the
time drawn on every frame and a beep each second, play it on all devices side by side, and photograph or film the
screens: the shown times differ by the gap (± one frame, 17 ms at 60 fps); a gap over about 30 ms is heard as an echo.
For example:
`ffmpeg -f lavfi -i testsrc=size=1280x720:rate=60 -f lavfi -i sine=f=1000:b=4 -t 1800 -pix_fmt yuv420p -c:v libx264 -c:a aac kino-timecode.mp4`.
Turn on each client's sync details too (drift, rate, zone), and save every device's diagnostics log (§18a) after the
run.

## 2. What is automated today

| Repo | Suite | Where it runs | What it covers |
|---|---|---|---|
| Theatre (`theatre/`) | `npm test` (Vitest, about 100 cases) | CI `theatre` job | Anchor maths, crypto, RBAC, playlist, chat, subtitles, rate limits, join order, lifecycle, disclosure, `/info` health; `contract.test.ts` checks every `protocol/examples` file and every message a test session really sends; `budget.test.ts` runs a scripted 2-hour, 10-viewer screen through the real `ScreenDO` (fakes in `test/harness.ts`) and guards the billed totals |
| | `scripts/smoke.mjs` | CI `smoke` job (local `wrangler dev`), then against each live theatre after its deploy | Every protocol feature end to end |
| | `scripts/budget.mjs` | By hand | Per-message busy time against a running theatre (RUNBOOK §7) |
| Windows (`kino-enhanced-windows`) | `tests/Kino.Core.Tests` (xUnit, about 176 cases) | CI `build` (windows-2025) | Sync engine with a simulated player (`SyncTests`, `SimPlayer.cs`), clock, status reporter, protocol and contract tests (`KINO_PROTOCOL_DIR`), chat, subtitles, media matching, YouTube, updates |
| | `LiveTheatreTests` (18) | CI `live` (ubuntu-24.04, local `wrangler dev`); skipped without `KINO_LIVE_THEATRE` | Password, co-host takes the timeline, RTT jump, tick gap, drop vs kick, playlist advance, shared subtitles, buffering hold and ready check, drop during the join's burst, refused reconnect, one burst at a time, leaving switches the engine off, rename, invite holders, now playing, Open now (link and YouTube), member rejoin |
| | Test flags `--synclog`, `--perturb`, `--autoplay`, `--seeks`; `tools/analyze-sync.mjs` | By hand | The real app's sync log (wiki Reference-Sync §16–17) |
| | No UI tests | — | C-21.5 is ⬜ for Windows |
| Web (`kino-enhanced-web`) | Vitest (about 214 cases) | CI `check` | Sync engine (`test/sync.test.ts`, `test/sim.ts`), parsing, subtitles, MKV, media, chat, RBAC, contract |
| | `test/live.test.ts` (12) | CI `live` (local `wrangler dev`); skipped without `KINO_THEATRE` | Host and viewer in sync through play, seek and pause; private screens; drop during the join's burst; silent reconnect; RTT jump; tick gap; YouTube end rule; co-host stands in and hands back; rename; invite holders; now playing; closed screen |
| | `scripts/e2e.mjs` (about 160 checks) | CI `live`: two headless Chrome profiles, the app's Worker, a local theatre | Gaps under 100 ms after play and seek, 80 ms after 8 s, 60 ms paused; chat, history, pasted and searched GIFs, reactions, pop-ups, slow down, mute and hide; roles, overrides, co-host, transfer and back, kick, ban; invite and new code; rename; now playing; shared SRT; MKV rewrap and its own subtitle track; YouTube plays or says why; watch alone; close |
| | `scripts/cross-sync.mjs` | By hand on a Windows PC (the real Windows app plus headless Edge or Chrome, a live theatre) | C-21.7.2's numbers for a web host with Windows and web viewers, and a Windows host with two web viewers (C-21.7.10; passed 2026-12-04). Not in CI: it needs a desktop |
| Android (`kino-enhanced-android`) | `:core:test` (JUnit, about 268 cases) | CI `build` (JVM) | Sync engine (`SyncTests.kt`, `SimPlayer.kt`), clock, status, protocol and contract, chat, people, media, YouTube, updates |
| | `LiveTheatreTest` (12) | CI `live` (local `wrangler dev`); skipped without `KINO_LIVE_THEATRE` | The Windows live set up to "leaving switches the engine off" |
| | `:app:testDebugUnitTest` (about 135) | CI `build` (Robolectric) | Screenshots of every screen, input, profiles, updater, Open with and Share |
| | `StartTest`, `ScreenDeviceTest` | CI `device`: Android 15 x86_64 emulator, local theatre at `10.0.2.2:8787` | The lobby; the app creates a screen, a second viewer (core session) joins, then the viewer count, chat, Add a link… and Play reaching the other viewer; an https link loads and plays |

Each client's sync tests are hand-ported from Windows and don't line up exactly (§7.6), which is what C-11.22 fixes.
No automated test puts **three different platforms** in one screen, and none measures sync on Firefox, Safari or a real
phone.

## 3. Matrix

**A** automated today (which test) · **B** automatable (how) · **M** manual only (why). "Bots" and "the cross job" are
§6. Test names are those of §2.

| Scenario | Windows | Web Chrome / Edge | Web Firefox | Web Safari / iOS | Android |
|---|---|---|---|---|---|
| **C-21.7.2 Sync** | A: `SyncTests` (simulated); `cross-sync.mjs` with the real app, on a PC. B: Windows bot; 30-minute run in the nightly cross job. M: a real decoder's drift over 30 minutes | A: e2e (100 / 80 / 60 ms), web live, `cross-sync.mjs`. B: a real Chrome viewer in the cross job | B: e2e on Playwright's Firefox (WEB-21.P1). M until then | B: Playwright WebKit approximates Safari. M: real Safari and iOS (autoplay, background tabs, lock screen) | A: `SyncTests`; `ScreenDeviceTest` (Play reaches the other viewer, no drift numbers). B: Android bot; a device test that joins the bots' screen and logs its drift. M: a real phone's hardware decoder |
| **C-21.7.3 Roles, permissions, moderation** | A: Windows live (password, kick vs drop, invite holders); theatre `rbac.test.ts`. B: bot role, override, mute, kick, ban commands. M: the Viewers menu and Roles page until C-21.5 | A: e2e (roles page, assign, Deny override, mute, kick, ban, co-host, transfer); web live (invite holders) | B: e2e on Firefox | B: e2e on WebKit. M: touch menus on iOS | A: Android live (password, kick); `PeopleScreenshotTest`. B: Android bot; device-test steps. M: long-press menus on a phone |
| **C-21.7.4 Chat, GIFs, reactions** | A: `ChatTests`, `ChatColorsTests`. B: bot chat, GIF URL and reaction commands; order and rate limit compared across bots. M: pop-ups and GIF rendering | A: e2e (both ways, history, pasted and searched GIFs, reactions, slow down, mute, hide) | B: e2e on Firefox | B: e2e on WebKit. M: iOS keyboard | A: `ChatTest`, `ChatScreenshotTest`; `ScreenDeviceTest` (a message from the other viewer shows). B: Android bot. M: keyboard and insets on a phone |
| **C-21.7.5 Shared subtitles** | A: Windows live `Shared_subtitles_reach_viewers_intact`; `SubtitleTests`. B: each bot shares a file; every other bot downloads it and parses it with its own parser; cue lists compared. M: rendering, style, offset | A: e2e (SRT shared and picked; MKV's own track); `subs.test.ts` | B: e2e on Firefox. M: rendering | B / M as Firefox | A: Android live `shared_subtitles_reach_viewers_intact`; `SubtitleTests`. B: Android bot. M: rendering on a phone |
| **C-21.7.6 YouTube** | A: Windows live (Open now with a YouTube video); `YouTubeTests`. B: bots with YouTube settings and a YouTube-like simulated player; the `item.ended` rule. M: real playback (YouTube refuses data-centre machines; ads; WebView2) | A: web live (end when everyone reports it); e2e (plays, or says why: on CI usually why). M: real playback in step | M: as Chrome | M: iOS needs a tap to start | A: `YouTubeTest`; on the emulator the item gets ready, but YouTube refuses to play there. M: a phone |
| **C-21.7.7 Handover** | A: Windows live (co-host takes the timeline) | A: web live (co-host stands in, hands back); e2e (transfer and back) | Same code as Chrome; B: e2e on Firefox | As Firefox | A: Android live (co-host takes the timeline). B (all): bots with the host and co-host on different platforms |
| **C-21.7.8 Network faults** | A: Windows live (silent reconnect, kick doesn't reconnect, drop during the join's burst, refused reconnect, tick gap, RTT jump). B: fault proxy (§6.6): cut and black-hole 10 s and 70 s. M: Wi-Fi off, sleep and lock on a PC | A: web live (same set). B: fault proxy; Playwright `setOffline` for a real browser. M: background-tab throttling, Wi-Fi to mobile data | B: `setOffline` on Firefox | M: iOS suspends background tabs and locks | A: Android live (same set). B: fault proxy; emulator network off in a device test (`svc wifi disable`, airplane mode). M: Wi-Fi to mobile data, Doze, app in the background |
| **C-21.7.9 Every platform in one screen** | B: the cross job (three bots, a real Chrome, the Android emulator). M: one session on real devices per release round (the gate for Phase 23) | B / M as Windows | M | M | B / M as Windows |

## 4. Scenarios

Each scenario lists setup, steps, pass criteria (with the spec's numbers) and what to record. Common setup: one test
clip per run (§1), the same file on every device; sync details on; diagnostics saved from every device afterwards. "Gap"
is a viewer's position minus the host's at the same instant.

Every row in §5 records: date; theatre and its `/info.deployedAt`; each device's platform, OS or browser version, Kino
version or web commit, and network; the scenario's numbers below.

### 4.1 C-21.7.2 Sync (§14)

**Setup.** A host and at least two viewers on different platforms (§1 pairings); the clip loaded everywhere.

**Steps.**
1. Viewers join while paused; the host plays.
2. After 60 s the host seeks forward 60 s, then back 30 s, 10 s apart.
3. The host pauses for 10 s and plays again.
4. A viewer joins late, while playing.
5. One viewer is knocked 1.5 s off (Windows `--perturb 1.5`; a bot's `knock`; by hand, a local seek isn't possible
   without moving everyone, so this step is bots and Windows only).
6. Keep playing for 30 minutes.

**Pass.**
- After every play, seek and pause, every viewer is within 100 ms of the host within 10 s (C-21.7.2). Observed on
  2026-12-04: under 1 s.
- Paused, every viewer is within 60 ms of the host (e2e's number; the engine's paused tolerance is 50 ms, §14.7).
- A late joiner is within 100 ms within 15 s (observed 14 s on 2026-12-04; the spec has no number, see §8).
- The 1.5 s knock recovers by rate alone (no `Seeking` zone, rate within 0.95–1.05) within 45 s.
- After 30 minutes of playback, every viewer is within 80 ms.
- Drift readouts and reported statuses agree: each viewer's own readout matches its measured gap within 20 ms, and
  the host's viewers list shows "sync" for everyone except while catching up.

**Record.** Per event and viewer: time to within 100 ms, worst gap after it, rate range, zones seen, hard seeks; RTT
and clock offset per client; the 30-minute gap; the knock's recovery time.

### 4.2 C-21.7.3 Roles, permissions and moderation (§8, §9)

**Setup.** A host on platform A, viewers on B and C; repeat with the host on each platform.

**Steps.** From A (and then from a co-host on B):
1. Create a role with `playback.seek`; assign it to the viewer on C; C seeks.
2. Give C a Deny override on `chat.send`; C tries to chat. Remove it.
3. Chat-mute C; C tries to chat, send a GIF and react. Unmute.
4. Kick C; C rejoins with the link. Ban C; C tries to rejoin.
5. A viewer tries an action it lacks (seek without permission).

**Pass.** Every change takes effect on the target's platform within 1 s, and its controls follow (enabled, disabled,
read-only). C's seek moves everyone. A denied action is refused by the theatre and the client says which permission
is missing ("You don't have permission to do that (…)"). Muted: "You are muted in this screen." Kicked: back to the
lobby with "You were removed from the screen.", and can rejoin. Banned: removed with the reason and can't rejoin. The
hierarchy holds: nobody can act on a role ranked at or above their own highest role (§8.2).

**Record.** Which platform set and which received each change; time to take effect; any wording that differs between
platforms.

### 4.3 C-21.7.4 Chat, GIFs and reactions (§18)

**Setup.** One viewer on each platform.

**Steps.** Each platform in turn sends a text message, a 500-character message, a pasted GIF link, a GIF from search,
and a reaction; then sends 6 messages within 5 s. A viewer joins late. Each viewer mutes one person's pop-ups and
hides another's chat.

**Pass.** Every message reaches every other platform within 1 s, in the same order everywhere, with the same name and
colour (wiki Reference-Chat-and-Notices §7.4). A 501st character can't be typed or sent. The sixth message is refused
with "Slow down a little.". GIFs show as GIFs (only allow-listed hosts). Reactions float on every platform and are not
in the late joiner's history; the late joiner sees the last messages (up to 100). Pop-ups show at the bottom left of
the video while the chat isn't in view. Mute and hide change only the device that set them.

**Record.** Per sender platform: delivery time and anything shown differently on a receiving platform.

### 4.4 C-21.7.5 Shared subtitles (§17)

**Setup.** One viewer on each platform; for each platform an SRT, a WebVTT and an ASS file for the clip, plus a file
over 1 MB compressed.

**Steps.** Each platform shares one file with "Also share with viewers"; every other platform picks the shared
subtitles. Each viewer sets a different timing offset and style. Then the oversized file is shared.

**Pass.** Every shared file reaches every other platform ("*name* shared subtitles: *file* (for *item*)") and shows
the same cues at the same times (within one frame) as on the sharer's device. Each viewer's offset (±10 s, 0.1 s
steps) and style apply only on that device. The oversized file is refused with a reason. Removing the item removes its
shared subtitles.

**Record.** Format, sharer and receiver platforms, whether the text and timing matched, the refusal text.

### 4.5 C-21.7.6 YouTube (§14.13)

**Setup.** A playlist of a YouTube video (about 3 minutes) followed by the clip. Real devices: YouTube doesn't play on
data-centre machines, so this is manual or bots only.

**Steps.** Play; seek twice; pause and play; let the YouTube item end; on another run the host skips ahead before the
end. One viewer shows YouTube's own controls and changes the quality.

**Pass.** After play and seek every viewer is within 0.5 s within 10 s and never more than 1.5 s for long (YouTube's
dead zone and hard seek; a drift over 0.5 s that lasts 6 s gets one seek). The speed never changes on YouTube items.
An ad counts as buffering. The screen moves on only when every connected viewer has finished (or left); the host's
skip moves everyone at once. A viewer that can't play the video says why and doesn't hold the screen up.

**Record.** Per viewer: worst gap, seeks, whether an ad played, time from the last viewer's end to the next item.

### 4.6 C-21.7.7 Handover (§7)

**Setup.** Host on A, co-host #1 on B, co-host #2 on C, a viewer on any platform; playing.

**Steps.** The host's network drops (§4.7 method, or quit the app). After 20 s the acting host seeks. Then the acting
host drops too. Then the host returns. Repeat with each platform as host. Separately: the host transfers ownership to
a viewer on another platform, and it is handed back.

**Pass.** Playback is never interrupted: no viewer's gap goes over 100 ms because of the handover. B becomes acting
host as soon as the theatre sees the host gone, and its seek moves everyone; when B goes too, C takes over. The acting
host can't transfer ownership, close the screen or change the host's or co-hosts' roles. The returning host takes
control at once; the acting host goes back to their role; chat says so. Transfer: the new host has host controls on
their platform and the old host becomes co-host #1.

**Record.** Time from drop to acting host on each platform's viewers list; anything a platform shows differently.

### 4.7 C-21.7.8 Network faults (§6.4, wiki Reference-Lobby-and-Screens §15)

**Setup.** Host and viewers on every platform, playing. Cut one device's network at a time: Wi-Fi off (and airplane
mode on phones), or the fault proxy for bots (§6.6), for **10 s** and for **70 s**. Phones: also switch Wi-Fi to mobile
data while playing; lock the phone for 1 minute; put the app in the background for 5 minutes.

**Pass.**
- 10 s: the device rejoins silently ("Reconnecting… (playback continues)" while it's down), keeps playing on the last
  anchor, and is within 100 ms within 10 s of the network coming back. Others see it as away, then back, with no
  "left" or "joined" line. Commands it sent while down are dropped.
- 70 s: the device gives up after 60 s and returns to the lobby with "The connection to the screen dropped and couldn't
  be restored within a minute."; the others see "*name* left" after the theatre's 60 s grace.
- Nobody else is disturbed: no anchor change, and every other viewer's gap stays within 100 ms. A dropped host hands
  over to a co-host as in §4.6.
- Wi-Fi to mobile data: an RTT jump in the next re-sync runs a full clock burst (C-11.4), and the gap stays within
  100 ms. Lock and background: a tick gap over 3 s runs a full burst (C-11.23) and the device is back within 100 ms
  within 10 s.

**Record.** Per platform and fault: how long until the client noticed (a silent drop can go unnoticed, §8), time to
rejoin, worst gap afterwards, what the others saw.

### 4.8 C-21.7.9 Every platform in one screen (§21)

**Setup.** Windows, web (two browsers), Android (and Linux when it exists) in one screen, each platform as host once;
a playlist of a local file, a URL video and a YouTube video, with auto-advance.

**Steps.** The whole playlist, with chat throughout, shared subtitles on the local and URL items, one moderation
action, one handover and one 10 s network cut.

**Pass.** Every criterion of §4.1 to §4.7 holds. This run is the gate for Phase 23.

**Record.** As §4.1 to §4.7, in one row per run.

## 5. Results

One row per run. Numbers as in each scenario's **Record**; details (logs, sample files) next to the row's date in the
run's CI artefacts or attached to the roadmap update.

| Date | Scenario | Theatre | Devices (platform, version, network) | Result | Numbers and notes |
|---|---|---|---|---|---|
| 2026-12-04 | C-21.7.2 (partial), C-21.7.10 | Aurora | One Windows PC: Windows app and headless Edge, same LAN | Pass | `cross-sync.mjs`. A: web host, Windows and web viewers; B: Windows host, two web viewers. After play, seek and pause every viewer within 100 ms in under 1 s (paused 0–1 ms); joiners within 14 s; a 1.5 s knock on the Windows viewer recovered by rate alone in 44.2 s (limit 45 s). Not covered: the 30-minute run, drift readouts compared, a knock on a web viewer, other browsers and networks |

## 6. Automation design: one CI job, every platform's core

### 6.1 The idea

Each client already separates a platform-neutral core from its UI and player: Windows `src/Kino.Core` (net10.0, no
Windows dependency; its live tests already run on Ubuntu), Android `core/` (plain Kotlin on the JVM; its live tests
already run there), web `src/core/` (runs in Node; the web live tests already do). Each core has a `ScreenSession` that
takes a player interface (`IPlayback`, `Playback`), and each test suite has the same simulated player (`SimPlayer`).

So each platform gets a small **bot**: a command-line program built from that platform's own core, with a real-time
simulated player. A coordinator starts one bot per platform (or several sessions in each), puts them all in one screen
on a local `wrangler dev`, drives play, seek, pause, roles, chat, subtitles, handover and network faults, and checks
that every engine ends up in the same place. It runs in one GitHub Actions job: no desktop, no phone, no secrets.

**What it proves:** the three cores interoperate on the real protocol and theatre (parsing, permissions, every flow);
the three sync engines and clock-sync implementations make the same decisions against one timeline under real network
timing; session logic (bursts, RTT jumps, tick gaps, reconnects, handover) behaves the same; the theatre holds up with
mixed clients and at the 25-viewer cap.

**What it doesn't prove:** real decoders (seek and start latency, audio clock drift, buffering signals from libmpv,
HTML5 or YouTube), anything in the UI (controls, layout, rendering of chat, GIFs and subtitles), platform timers under
real conditions (background tabs, Doze, Windows timer resolution, sleep), real networks (Wi-Fi roaming, mobile data,
NAT timeouts), YouTube's player, file access, installers and updaters. The simulated player is the same model on all
three, so it can't find a bug in a player adapter. Those stay with the real-UI tests (§6.8) and the manual runs (§4).

### 6.2 The bots

| Platform | Where | Built from | Run | Notes |
|---|---|---|---|---|
| Windows | `kino-enhanced-windows/tools/Kino.Bot/` (console app, net10.0) | `src/Kino.Core` (`ScreenSession.CreateAsync`, `JoinByCodeAsync`, `JoinResolvedAsync`) and a copy of the tests' `SimPlayer` with a real-time driver | `dotnet run --project tools/Kino.Bot -c Release -- …` | The test hooks (`SimulateNetworkDrop`, `SimulateTickGap`, `PingHeadStartForTestMs`) are `internal`: add `InternalsVisibleTo("Kino.Bot")` next to the tests' one. On Linux it doesn't exercise Windows' timer resolution (variant B in §6.7 does) |
| Android | `kino-enhanced-android/core/src/test/kotlin/…/bot/BotMain.kt`, Gradle task `:core:bot` (JavaExec on the test runtime classpath; or a jar built once with `:core:botJar`) | `core` (`ScreenSession.create`, `joinByCode`, `joinResolved`), the tests' `SimPlayer` | `java -jar core/build/libs/kino-bot.jar …` | In the test source set, Kotlin's module-`internal` hooks (`simulateNetworkDrop`, `simulateTickGap`, `pingHeadStartForTestMs`) are visible. Build the jar before the run so Gradle isn't in the loop |
| Web | `kino-enhanced-web/scripts/bot.ts`, bundled with esbuild (already a dependency through Vite) to `bot.mjs` | `src/core/session.ts`, `identity.ts`, `net.ts`, and `test/sim.ts`'s `SimPlayer` with the real-time driver of `test/live.test.ts` (`livePlayer`) | `node bot.mjs …` | Uses Node 24's `WebSocket` and WebCrypto. `ticker.ts` falls back to `setInterval` without a Worker. `simulateNetworkDrop()` is public |

Each bot process can host several sessions (`--sessions`), each with its own identity, so the 25-viewer soak needs
three processes, not 25 JVMs. Each bot is a thin layer: the logic under test is the platform's own core, unchanged.

**Real-time simulated player.** The tests' model (seeks freeze playback for `seekLatency`; speed applies at once;
stops at the end), advanced by the real elapsed time every 10 ms, with knobs the coordinator can set: seek latency
(default 50 ms), start latency, a clock error in ppm (the player plays at `speed × (1 + ppm·10⁻⁶)`, as a real audio
clock does), a knock (jump by *s* without being asked), a stall (buffering for *s*), the file's length, and a YouTube
mode (positions only every 200 ms, extrapolated; `setSpeed` ignored; YouTube settings).

### 6.3 Bot control protocol

One JSON object per line on stdin (commands) and stdout (replies and events); the same in all three bots, so the
coordinator doesn't care which platform it talks to. Logs go to stderr.

Command: `{"id": 7, "session": "and-1", "cmd": "seek", "to": 120}` → reply `{"id": 7, "ok": true}` or
`{"id": 7, "ok": false, "error": "forbidden"}`.

| Commands | Arguments |
|---|---|
| `open` | `session`, `name`, `profile` (a fresh identity unless given) |
| `create`, `join`, `leave` | `create`: `name`, `visibility`, `password`, `maxViewers`; `join`: `code`, `password` (reply has `code`) |
| `play`, `pause`, `seek`, `next`, `previous` | `seek`: `to` |
| `add` | `kind` (`local`, `url`, `youtube`), `name`, `duration`, `url`; `mapLocal`: the item's file is "loaded" in the simulated player |
| `chat`, `gif`, `react`, `rename` | `text`, `url`, `emoji`, `name` |
| `ready.start`, `ready.answer`, `hold.release` | `id`, `ready` |
| `role.create`, `role.assign`, `override`, `cohost`, `transfer`, `mute`, `kick`, `ban` | as the protocol messages (`protocol/README.md`) |
| `settings` | any screen setting (`bufferingPolicy`, `autoAdvance`, …) |
| `subs.share`, `subs.fetch` | `item`, `path`, `format`; `fetch` replies with the SHA-256 of the file and the parsed cues' count, first and last cue (times in ms and text) |
| `player` | `knock`, `stall`, `seekLatency`, `ppm`, `length`, `youtube` |
| `net.drop`, `clock.gap`, `clock.headStart` | the session test hooks (drop the socket; the next tick comes *ms* late; pings claim to be *ms* older) |

| Event | Fields |
|---|---|
| `sample` (every 100 ms) | `wall` (this machine's clock, ms with a fraction: .NET `DateTime.UtcNow`, JVM `Instant.now()`, Node `performance.timeOrigin + performance.now()`), `pos`, `paused`, `speed`, `zone` (camelCase, as the web names them), `drift`, `seq`, `theatreMinusWall` (the bot's `theatreNow()` minus `wall`), `rtt`, `reconnecting`, `status` (the last status sent) |
| `msg` | Every server message, summarised the same way in all bots: `type` and the fields a check needs (chat `id`, `from`, `text` or `gif`; viewers' ids, roles, status, acting host; `error` code; `hold` names; `item` id) |
| `closed` | `reason` (the session end, as the UI would show it) |

### 6.4 Assertions

All bots run on one machine, so their `wall` clocks are the same clock: the coordinator interpolates every bot's
position at common instants and computes each viewer's gap to the host, as `cross-sync.mjs` does. It checks:

- **The spec's numbers** (§4) as hard limits: they decide pass or fail.
- **Engine agreement**, tighter, because the simulated players are ideal: after play and seek every gap under 20 ms
  within 3 s; the same zones in the same order on every bot for the same event; a knock of the same size recovers in
  the same time on each platform within 0.5 s, with the same number of hard seeks (zero for 1.5 s).
- **Clock agreement:** `theatreMinusWall` of every bot within 5 ms of the others (a local theatre answers in about a
  millisecond). With an asymmetric delay from the fault proxy (say 40 ms one way), every bot shows the same error
  (about 20 ms: the NTP-style estimate splits the round trip evenly, §14.3).
- **Messages:** every bot saw the same chat ids in the same order, the same viewers list after each change, the same
  `error` code for the same refused action, and the same parsed subtitle cues.

Samples (CSV per bot) and a Markdown report (per check: the numbers and the limit) are kept as the run's artefacts,
and give §5 its rows.

### 6.5 Scenarios as scripts

Scenarios are small Node modules (`testing/cross/scenarios/*.mjs`) that call the coordinator's API: `bots.web[0].seek(120)`,
`await gaps.within(100, "10 s")`, `proxy.and[1].blackhole("70 s")`. One per C-21.7 sub-task, each run with the host on
each platform in turn; C-21.7.9's script runs them all in one screen.

### 6.6 Network faults

Each bot reaches the theatre through its own small TCP proxy (`testing/cross/netproxy.mjs`, Node `net`; HTTP and the
WebSocket upgrade both pass through), which the coordinator controls:

| Fault | What the client sees | Used for |
|---|---|---|
| `delay` up/down ms, `jitter` ms | Longer or asymmetric round trips | RTT jumps (C-11.4), offset error with asymmetry, lead from a slow viewer (§14.5) |
| `cut` | Sockets reset now (the close is seen at once) | 10 s and 70 s outages with a visible drop |
| `blackhole` *s* | Nothing passes, sockets stay open | A silent outage: how long each platform takes to notice (§8) |
| `refuse` *s* | New connections closed at once | Reconnect attempts failing during an outage |

`net.drop` (the session's own hook) remains for the plain "socket dropped" case, as in the live tests.

### 6.7 The CI job

**Variant A (recommended): one job.** `.github/workflows/cross.yml` in this repo, on `ubuntu-24.04`:

1. Check out this repo and the three client repos (at `main`, or the refs given to a manual run).
2. Set up Node 24, .NET 10 and Java 21 (the same actions the client CIs use).
3. Build the bots: `dotnet build tools/Kino.Bot -c Release`; `./gradlew :core:botJar`; esbuild `scripts/bot.ts`.
4. Start `wrangler dev --port 8787` in `theatre/` (the snippet every client CI uses).
5. `node testing/cross/run.mjs --set quick|standard|soak`.
6. Upload `testing/cross/out/` (samples, report, `wrangler.log`).

| Trigger | Set | Time |
|---|---|---|
| Pull requests and pushes touching `theatre/`, `protocol/` or `testing/` | `quick`: C-21.7.2 to C-21.7.8 with short runs | about 10 min |
| Nightly (`schedule`) and manual | `standard`: every host platform, the 30-minute run, the 70 s outages | about 60 min |
| Weekly and manual | `soak` (§6.9) | about 3.5 h (a hosted job may run 6 h) |

It doesn't block theatre deploys at first; once it has been green for two weeks, the `quick` set joins the deploy
job's `needs`. The deploy filter in `ci.yml` only looks at `theatre/` and `protocol/`, so this folder never deploys a
theatre. Later, a `workflow_call` entry lets each client repo run the `quick` set with its own pull request's code.

**Variant B: a matrix against a shared live theatre.** Each bot on its own OS (the Windows bot on `windows-2025`, so
Windows timers are real; the others on Ubuntu or macOS), all joining one screen on Aurora or Nova. There is no common
clock across runners, so positions can't be compared exactly: each bot's own drift (`pos − E(theatreNow)`) and
`theatreMinusWall` against the runners' NTP-synced clocks (a few ms) are compared instead. Useful for "different
networks" and for the live theatres, not as the gate. Its cost on the free tier is small (RUNBOOK §7: a 10-viewer
screen-hour is about 166 rows written of 100,000 a day).

### 6.8 Where the real-UI tests fit

- **Web e2e:** a `--join <theatre>#<code>` mode (or a small `scripts/viewer.mjs`) opens the real app in headless
  Chrome as one more viewer of the bots' screen and records `{t, pos, paused}` every 50 ms, as `cross-sync.mjs` does.
  Same machine, same clock: its gap is measured like the bots', with a real HTML5 decoder. Firefox and WebKit join the
  same way once Playwright's browsers are installed (WEB-21.P1).
- **Android emulator:** a device test like `ScreenDeviceTest` that joins a given code (instrumentation arguments
  `kinoTheatre`, `kinoCode`) and logs its engine's zone, drift and `theatreMinusWall` to logcat (the `KinoDeviceTest`
  tag is already read by CI). The emulator's wall clock isn't exactly the host's, so its own drift is compared rather
  than a position gap. Real libmpv (software decoding). Adds the KVM and emulator steps (about 5 minutes) to the
  `standard` set only.
- **Windows app:** `cross-sync.mjs` stays the real-app test on a PC. Worth trying on `windows-2025` (hosted runners
  have a desktop session; libmpv would render through Direct3D's software device); until that works it is manual.
- **Per-repo suites** (unit, live, e2e, emulator, smoke) stay the gates in their own repos; the cross job doesn't
  replace any of them.

### 6.9 Soak and scale (C-21.8)

The `soak` set: 25 sessions at the cap (9 web, 8 Windows, 8 Android, in three bot processes) plus one real Chrome
viewer, for 3 hours, on a local theatre, with:

- three 55-minute items with auto-advance; a seek every 15 minutes, a pause every 30;
- chat about once a minute from every fifth viewer, a GIF every 10 minutes, 30 reactions an hour, a ready check an
  hour;
- every session dropped once an hour (`cut`, under 60 s), one RTT jump an hour, and simulated players with clock errors
  between −40 and +40 ppm.

**Pass:** the theatre never refuses normal traffic (`rate_limited` only for the deliberate 6-in-5-s chat test); every
viewer, the real Chrome included, is within 100 ms within 10 s after each event and within 80 ms in between; no
session ends unexpectedly. **Record:** messages sent and received per viewer-hour (compare with RUNBOOK §7), the
theatre's busy time per message (as `scripts/budget.mjs`), the bots' memory. One soak run against a live theatre, read
on its Cloudflare dashboard afterwards, is also C-1.9's pending dashboard check (about 1% of a day's rows).

### 6.10 Order of work

1. Sync test vectors (§7): every engine passes the same files.
2. Web bot, coordinator and `quick` set with three web bots (proves the harness with one toolchain).
3. Windows bot, then Android bot; `standard` set nightly.
4. Fault proxy; the C-21.7.8 scripts.
5. Real Chrome viewer and Android emulator in the `standard` set.
6. `soak` weekly.

## 7. Shared sync test vectors (C-11.22)

Vectors are language-neutral JSON scenarios that every engine (and the theatre, for the anchor maths) runs in its own
CI and must match exactly. **Done 2026-12-09:** 47 vectors in `protocol/sync-vectors` (its README has the format as
built, the runner rules and how to add one), run by the web, Windows and Android test suites and, for the anchor
files, by the kino CI's protocol job against `theatre/src/anchor.ts`. Before, each engine's tests were ported by hand. They are the foundation of §6: if the engines
agree on the vectors, the bots measure the network and the session, not the maths.

### 7.1 Where

`protocol/sync-vectors/*.json`, as C-11.22 says. Every client CI already checks out `protocol/` from this repo for the
contract tests (`KINO_PROTOCOL_DIR`; Android with a sparse checkout of `protocol`), so they get the vectors for free.
**Before adding them**, change the `changes` job in `.github/workflows/ci.yml` to ignore that folder as it ignores
Markdown (add `| grep -v '^protocol/sync-vectors/'`), otherwise every vector change deploys every theatre; and let the
`protocol` job parse them as it parses the examples.

### 7.2 Format

One file per scenario. Four kinds:

```text
{
  "format": "kino-sync-vector", "version": 1,
  "id": "engine/late-start-correction",       // folder/file name without .json
  "title": "…", "spec": ["§14.5", "§14.8"],    // what it pins
  "kind": "engine" | "clock" | "status" | "anchor",
  "tolerance": 1e-6,                           // absolute, for every number compared
  … kind-specific fields, then "steps": [ … ]
}
```

**`engine`**: the sync engine with a scripted player.

| Field | Meaning |
|---|---|
| `settings` | `"default"` or `"youtube"`, optionally with `"overrides": { … }` in the web's key names (`enterCorrection`, `stuckSeekMs`, …) |
| `engine` | Initial `enabled`, `requireLoadedItem`, `loadedItemId`, `personalOffsetMs` |
| `player` | Initial `position` (s or `null`), `duration` (s or `null`), `paused`, `buffering` |
| `steps[].t`, `steps[].theatre` | Local and theatre time (ms) for this step: `localNow()` and `theatreNow()` return them |
| `steps[].player` | Fields that change before this step (what the player now reports) |
| `steps[].do` | `anchor` (with `anchor`), `tick` (with `dt` in s, 0–1), `fire` (run the scheduled start), `set` (with `set`: engine fields or `settings`) |
| `steps[].expect` | After the step: `zone`, `drift`, `rate`, `seekLatency` (the engine's status; omitted for `fire`), and `commands`: the player calls in order, `{"seek": s}`, `{"setPaused": b}`, `{"setSpeed": r}`, `{"schedule": ms}` |

**`clock`**: `ClockSync`. Steps `{"do": "sample", "t0", "ts", "t1"}`, `{"do": "commit", "expect": {"ok", "offset",
"rttMs", "isSynced"}}`, `{"do": "pending", "expect": {"pendingRttMs"}}`, `{"do": "discard"}`, and the pure rule
`{"do": "rttJumped", "round", "committed", "expect": true | false}`.

**`status`**: `StatusReporter`. Steps `{"now", "zone", "mismatch", "drift", "expect": "catching" | … | null}` (`null`:
nothing to send).

**`anchor`**: `expectedAt` (`{"anchor", "now", "expect"}`) for every client, and the theatre's `startLead`, `play`,
`pause`, `seek` and `load` (`theatre/src/anchor.ts`) for the theatre.

### 7.3 Runner rules

- The player is a fake: its state starts as `player`, each step's `player` fields overwrite it, and the engine's
  commands change it for the rest of the step and after (`setPaused` sets `paused`, `seek` sets `position`; `setSpeed`
  is only recorded). Each step's command list starts empty.
- `schedule(delay, action)` is recorded as a command and the action kept; a `fire` step runs it.
- Numbers match within `tolerance`. Zones use the web's names; Windows and Android lower-case the first letter of
  their enum names (`InSync` → `inSync`). `NaN` and "none" are `null`.
- Every engine runs every file: Windows as an xUnit theory over the folder, web as a Vitest `describe.each`, Android as
  a parameterised JUnit test, the theatre over the `anchor` files. A missing folder fails, as the contract tests do.
- A vector is written by recording a closed-loop run of one engine (the tests' `SimHarness`) into this open-loop form
  (`protocol/sync-vectors/generate.mjs`, using the web engine), then read and checked by hand. Changing a vector changes
  behaviour: wiki Reference-Sync changes in the same commit.
- First set: one vector for each case in today's hand-ported tests (green zone, hysteresis, convergence from 0.3, −1,
  3 and −3 s without overshoot, 1.5 s by rate only, far off then seek-latency learning, YouTube's band and stuck seek,
  files never stuck-seek, paused hold, scheduled start, late anchor, back-to-back seeks, throttled seeks hold 1.00×,
  stale anchors, personal offset, end of a shorter copy, the loaded-item gate, not enabled, settings switch, buffering;
  clock: lowest RTT, blend or replace, pending and discard, the RTT-jump table; status: catching threshold, 2 s
  buffering, debounce, waiting, no file, mismatch; anchor: `now <= at`, lead clamps).

### 7.4 Worked example

Recorded from the web engine (`src/core/sync.ts`, default settings) on 2026-12-09. A play anchor arrives 200 ms before
its scheduled start; the player waits paused at 0 and is put at 10 s; the start fires; then it plays at 1.00× but
0.4 s behind (a slow start). The engine settles for 1 s plus 3 samples (ticks at 450 to 1450 ms), then starts rate
correction, ramping 0.125% per tick (slew 0.5%/s) towards +4% (gain 0.10 × 0.4 s).

```json
{
  "format": "kino-sync-vector",
  "version": 1,
  "id": "engine/late-start-correction",
  "title": "A scheduled start, then a 0.4 s lag eased back by rate after settling",
  "spec": ["§14.5", "§14.6", "§14.7", "§14.8"],
  "kind": "engine",
  "tolerance": 1e-6,
  "settings": "default",
  "engine": { "enabled": true, "requireLoadedItem": true, "loadedItemId": "a", "personalOffsetMs": 0 },
  "player": { "position": 0, "duration": 600, "paused": true, "buffering": false },
  "steps": [
    {
      "t": 0, "theatre": 1000000, "do": "anchor",
      "anchor": { "itemId": "a", "state": "playing", "position": 10, "rate": 1, "at": 1000200, "seq": 5 },
      "expect": { "zone": "starting", "drift": 0, "rate": 1, "seekLatency": 0.3,
                  "commands": [{ "seek": 10 }, { "schedule": 200 }] }
    },
    { "t": 200, "theatre": 1000200, "do": "fire", "expect": { "commands": [{ "setPaused": false }] } },
    { "t": 450, "theatre": 1000450, "player": { "position": 9.85 }, "do": "tick", "dt": 0.25,
      "expect": { "zone": "settling", "drift": -0.4, "rate": 1, "seekLatency": 0.3, "commands": [] } },
    { "t": 700, "theatre": 1000700, "player": { "position": 10.1 }, "do": "tick", "dt": 0.25,
      "expect": { "zone": "settling", "drift": -0.4, "rate": 1, "seekLatency": 0.3, "commands": [] } },
    { "t": 950, "theatre": 1000950, "player": { "position": 10.35 }, "do": "tick", "dt": 0.25,
      "expect": { "zone": "settling", "drift": -0.4, "rate": 1, "seekLatency": 0.3, "commands": [] } },
    { "t": 1200, "theatre": 1001200, "player": { "position": 10.6 }, "do": "tick", "dt": 0.25,
      "expect": { "zone": "settling", "drift": -0.4, "rate": 1, "seekLatency": 0.3, "commands": [] } },
    { "t": 1450, "theatre": 1001450, "player": { "position": 10.85 }, "do": "tick", "dt": 0.25,
      "expect": { "zone": "settling", "drift": -0.4, "rate": 1, "seekLatency": 0.3, "commands": [] } },
    { "t": 1700, "theatre": 1001700, "player": { "position": 11.1 }, "do": "tick", "dt": 0.25,
      "expect": { "zone": "correcting", "drift": -0.4, "rate": 1.00125, "seekLatency": 0.3,
                  "commands": [{ "setSpeed": 1.00125 }] } },
    { "t": 1950, "theatre": 1001950, "player": { "position": 11.35 }, "do": "tick", "dt": 0.25,
      "expect": { "zone": "correcting", "drift": -0.4, "rate": 1.0025, "seekLatency": 0.3,
                  "commands": [{ "setSpeed": 1.0025 }] } }
  ]
}
```

Why each step: at 0 the start is 200 ms away (≤ 1.5 ticks), so the engine holds paused, seeks to the start position
(off by more than the 0.05 s paused tolerance) and arms the start timer. The fire unpauses and starts the 1 s settle.
At 450 the first playing step clears the late-anchor check (0.4 s is under the 3 s hard seek). The tick at 1200 is past
the settle but has 1 sample, 1450 has 2; at 1700 the median of 3 is −0.4 s, over the 0.25 s entry threshold.

### 7.5 Differences between the engines (2026-12-09)

Read side by side: Windows `src/Kino.Core/Sync/*.cs` and `Protocol/Messages.cs`, web `src/core/sync.ts` and
`protocol.ts`, Android `core/src/main/kotlin/me/sriharan/kino/core/sync/*.kt` and `protocol/Messages.kt`, theatre
`src/anchor.ts`.

**The same everywhere:** every constant (default and YouTube settings, clock burst sizes, blend and replace
thresholds, RTT-jump factor, minimum and cooldown, status delays and the catching threshold); the engine step's
branches, their order and conditions, the stuck-seek rule, seek-latency learning, `expectedAt`, the rate controller,
the clock commit and the status reporter.

**Different:**

1. **Zone names:** PascalCase enums on Windows and Android, camelCase strings on the web. Naming only; vectors use the
   web's.
2. **A non-finite drift** (a player reporting `NaN` as its position): if the controller is already correcting, C#'s
   `Math.Sign(NaN)` throws `ArithmeticException` (`RateController.cs`), while JavaScript and Kotlin carry `NaN` into
   the deviation, which then stays until the next reset (the speed isn't changed). The median also orders `NaN`
   differently: first in C# (`OrderBy`), last in Kotlin (`sorted`), unspecified in JavaScript (`sort` with a `NaN`
   comparison). No adapter is known to report `NaN` (libmpv reports "unavailable", HTML5 `currentTime` is a number),
   but the engines should agree: proposed rule, a non-finite position counts as none (`Idle`), pinned by a vector.
   **Fixed 2026-12-09** in all three engines (`engine/nan-position`).
3. **A negative `dt`:** C#'s `Math.Clamp` and Kotlin's `coerceIn` throw when the lower bound is above the upper one;
   the web's `clamp` returns the upper bound. Every session clamps `dt` to 0–1 s, so it can't happen. **Fixed
   2026-12-09:** every engine's `tick` now clamps `dt` to 0–1 s itself, a non-finite one counting as 0
   (`engine/dt-range`).
4. **Unknown anchor states:** clients treat anything but `"playing"` as paused; the theatre's `expectedPosition` treats
   anything but `"paused"` as playing. Only the two values exist today.
5. **The scheduled-start timer:** Windows `Task.Delay` on the thread pool (whole milliseconds, and Windows' timer
   granularity, often 15.6 ms); Android a shared daemon `ScheduledExecutorService` (microseconds); web main-thread
   `setTimeout` (delayed in background tabs). Not maths, but it sets each platform's start instant: C-21.7.2 should
   record start skew per platform.
6. **Tick sources:** Windows `PeriodicTimer`; Android a coroutine loop that copies `PeriodicTimer`'s catch-up rule;
   web a Worker's `setInterval` (main-thread fallback). Late ticks are logged from 1000 ms on Windows and Android, from
   3000 ms on the web (diagnostics only; the 3 s burst rule is the same).
7. **`rtt` rounding** when reported: Windows `Math.Round(x, 1)` (half to even), Android `Math.rint(x × 10) / 10` (half
   to even, copying .NET), web `Math.round(x × 10) / 10` (half up). The theatre rounds to whole ms, so nobody sees it.
8. **The same in all three, but bugs** (wiki Reference-Sync §20), which vectors would pin until fixed: the YouTube
   initial seek latency (0.5 s) is never applied, because `seekLatency` is set only from the settings the engine was
   built with; and the engine is enabled even when the join's clock burst committed nothing.
9. **The tests:** the sync test files have 29 cases (Windows; its waiting and no-file cases are in
   `MediaMatchTests.cs`), 30 (web, with the status reporter and message parsing) and 35 (Android, with the web's extra
   cases and an engine step-cap case); the sets overlap but don't match. The vectors now pin the shared cases; the hand-ported tests stay.

## 8. Findings and open questions

1. **A silent outage may go unnoticed** (affects C-21.7.8). There is no app-level heartbeat; a drop is seen only when
   the socket closes (wiki Reference-Lobby-and-Screens §15). Windows sets a 30 s WebSocket keep-alive without a
   timeout, OkHttp on Android fails the socket when a 30 s ping gets no pong, browsers and Node have nothing. With a
   black-holed network a client may not notice a 70 s outage in time to "return to the lobby", while the theatre may
   still hold its seat. The fault proxy's `blackhole` measures it per platform; the spec may need a rule.
2. **"Within 100 ms" is stricter than the engine.** Rate correction starts at 250 ms (§14.7), so a viewer that lands
   100–250 ms off (a late join, a missed scheduled start) stays there by design. Joiners have no number in the spec;
   15 s is proposed above. Record the cases where a viewer sits in that band.
3. **"Within 80 ms after 30 minutes"** holds only if correction ran recently or the player's clock is within about
   44 ppm of the system clock (80 ms over 1800 s). Record each player's ppm (drift per minute while in the dead zone).
4. **Chat pop-up corner:** spec §18 and the pop-up row of wiki Reference-Player-Layout's platform table still say
   bottom right; wiki Reference-Chat-and-Notices §7.3 (the owner's design, 2026-12-08) and the code say bottom left.
   The release checklists follow bottom left.
5. **C-21.7.10 runs on a PC, not in CI:** its acceptance criterion asks for a CI job on a Windows runner. The cross job
   (§6) covers the cores in CI; the real Windows app in CI is the open part (§6.8).
