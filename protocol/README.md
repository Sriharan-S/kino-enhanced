# Kino Protocol — v1

The contract between Kino clients (Windows, Linux, Android, Web) and theatres (Cloudflare Workers).
Product behaviour is described in the [wiki](https://github.com/Sriharan-S/kino-enhanced/wiki/docs). This document covers the wire format only.

- **Version:** `1` (theatre reports `protocol` and `minProtocol` in `/info`).
- **Features:** additive features are listed as `features: string[]` in `/info` and in `welcome`. A client uses a
  feature only when the theatre lists it, and otherwise behaves as before. That way new clients keep working with older
  theatres and the version stays the same. (Released clients count a theatre as usable when
  `minProtocol <= their version <= protocol`. A version bump would only make sense for a breaking change, so
  additive changes are flagged instead.)

  | Feature | Since | Means |
  |---|---|---|
  | `name.set` | 2026-12-09 | The `name.set` message: change your display name while in a screen. |
  | `lobby.nowPlaying` | 2026-12-09 | The `showNowPlaying` screen setting, and `nowPlaying` in `/lobby`. |
  | `invite.permission` | 2026-12-09 | Screen info is per viewer: only `screen.invite` holders get the current code (§4.5). |
  | `react.emoji` | 2026-12-12 | `react` takes any single emoji, not just the legacy eight (§4.1). Clients offer an emoji picker only when this is listed. |
  | `tracks.control` | 2026-12-13 | Tracks for everyone (§4.6): the `item.tracks` message, `Item.tracks`, and the permission `tracks.control` (co-hosts by default). |
  | `youtube.quality` | 2026-12-13 | The `youtubeQuality` screen setting: the highest picture height for YouTube items played natively (wiki docs §15.6). |

  A theatre that doesn't send `features` (before 2026-12-09) has none of them.
- **Compatibility:**
  - A client whose version is below `minProtocol` is rejected with `update_required`.
  - Additive changes (new optional fields or message types) don't bump the version, and clients **must ignore unknown fields and message types**.
  - Breaking changes bump the version.
- **Examples:** every message below has a canonical example in [`examples/`](examples), named after its type. They are
  contract tests: the theatre's `theatre/test/contract.test.ts` (run by CI) feeds every client example to the theatre's
  validator and checks that it understands every field, checks every server example against the theatre's message types
  (exactly those fields, no others), checks every message the theatre really sends in a test session the same way, and
  fails if an example is missing or the folder can't be found. Clients parse the server examples with their own parsers.
- **Sync test vectors:** [`sync-vectors/`](sync-vectors) holds language-neutral scenarios for the sync engine,
  clock, status reporter and anchor maths (C-11.22) that every client and the theatre replay in CI (its README).
- **Track vectors:** [`track-vectors/`](track-vectors) holds language-neutral cases for matching a track chosen for
  everyone (§4.6, feature `tracks.control`) against a device's own tracks: language tags, labels, matches and a lock's
  allowed set (C-12.18). Every client runs them in its tests (its README).

## 1. Conventions

| Item | Convention |
|---|---|
| Encoding | UTF-8 JSON |
| Times | Theatre time, Unix **milliseconds** (`at`, `ts`, `serverTime`) |
| Media positions | **Seconds**, as floating point (`position`, `to`, `duration`) |
| IDs | Opaque strings. `screenId` is internal: clients may use it, but **never display it** |
| Codes | 6 characters, Crockford base32 (`0-9 A-Z` without `I L O U`). Input is normalised: case-insensitive, `I/L→1`, `O→0` |

## 2. HTTP API

All responses are JSON with CORS `*`. Errors look like `{ "error": { "code": "...", "message": "..." } }`.

| Method & path | Purpose | Response |
|---|---|---|
| `GET /info` | Health, identity, version, latency probe | `{ id, name, protocol, minProtocol, status, time, deployedAt, features }` |
| `GET /lobby` | Discoverable screens (excludes hidden private ones) | `{ theatre: {id, name}, screens: [{ code, name, visibility, viewers, maxViewers, host, nowPlaying }] }` |
| `POST /screens` | Create a screen | `201 { theatre, code, screenId, claim }` |
| `GET /resolve/<code>` | Look up a code (join by code or link) | `{ code, screenId, name, visibility, requiresPassword }`, or `404` |
| `GET /screens/<code>/ws` | WebSocket upgrade into the screen. `<code>` may also be a code the screen had before a regeneration; then only its members and the host get in, and others get `not_found` on `hello` | `101` |
| `POST /screens/<code>/subs?item=&format=&name=` | Share a subtitle file for an item. Body: the file, **gzip-compressed**, at most 1 MB. `Authorization: Bearer <perScreenToken>`; needs `subtitles.share`. | `201 SubMeta` |
| `GET /screens/<code>/subs/<id>` | Download a shared subtitle file (gzip). Members only (`Authorization: Bearer <perScreenToken>`). | `200` gzip body |

`/info.status` (wiki docs §4.3) is `ok`, `degraded` or `quota_exhausted`, and clients use a theatre for new screens only
when it is `ok`. `/info` never calls a Durable Object (it stays cheap enough to be the ping), so the status is what that
Worker instance has seen of its own Durable Object calls: `quota_exhausted` after a call failed with Cloudflare's
free-plan limit error (or a full database) in the last 5 minutes, with no call succeeding since; `degraded` after 3
failed calls within a minute with none succeeding since, or while the operator drains the theatre (the `THEATRE_STATUS`
secret, `theatre/RUNBOOK.md`). Requests that fail on a free-plan limit get `503 quota_exhausted`. Once the Worker's own
daily requests run out, Cloudflare answers instead of the theatre, and clients count the theatre as unreachable.

`nowPlaying` is the current item's title when the host turned on `showNowPlaying` and the screen is public. Otherwise
it is `null`, and it is always `null` for private screens. Older theatres leave it out.

The WebSocket and subtitle routes accept a screen's **retired codes** (the ones it had before `code.regenerate`) as well
as its current one, for its members only. That way viewers who never get the new code (§4.5) can still reconnect and
fetch subtitles. `GET /resolve` never accepts a retired code, so old links stop working for anyone new.

Subtitles go over HTTP because WebSocket messages on Workers are capped at 1 MiB. `format` is `srt`, `vtt`, `ass` or `ssa`.
There are at most 20 files per item and 100 per screen. Files are deleted with their item.

`POST /screens` body: `{ name, visibility: "public"|"private", password?, hidden?, maxViewers? }`.
- `password` is required for private screens.
- `hidden` only applies to private screens.
- `maxViewers` is clamped to 2–25 and defaults to 10.

The returned `claim` is a **one-time owner secret**. The creator presents it in `hello`, and their per-screen token becomes the owner token.

## 3. Identity

```
deviceSecret   = 32 random bytes, generated once per device, stored locally, never sent
perScreenToken = hex( HMAC-SHA256(key = deviceSecret, message = UTF-8(screenId)) )
```

The theatre stores only `SHA-256(perScreenToken)`. The public viewer `id` is the first 12 hex characters of that hash.

## 4. WebSocket messages

Envelope: `{ "type": "<type>", "data": { ... } }`. Messages are limited to 16 KiB.

### 4.1 Client → theatre

| Type | Data | Who | Notes |
|---|---|---|---|
| `hello` | `{ protocol, token, name, device, password?, claim? }` | anyone | **Must be the first message.** `device`: `windows`/`linux`/`android`/`web`. |
| `ping` | `{ t0 }` | joined | `t0` is in the **client's** monotonic ms clock; it is echoed back. |
| `name.set` | `{ name }` | joined | Feature `name.set`. Your new display name, cleaned like `hello`'s name (1–32 characters, trimmed, control characters dropped, runs of spaces collapsed). Everyone gets `viewers` (and `cohosts` if you are a co-host), and chat says "*old* is now called *new*" (not for muted viewers). An unchanged name is ignored. At most 5 changes a minute (`rate_limited`). Send the new name in later `hello`s too, or a reconnect sets the old one again. |
| `rtt` | `{ value }` | joined | Your measured round-trip time in ms, so others can see it. |
| `buffering` | `{ value }` | joined | Older form of `status` (`true` = `buffering`, `false` = `sync`). |
| `status` | `{ value: "sync"\|"catching"\|"buffering"\|"mismatch"\|"waiting"\|"nofile" }` | joined | Your sync status (§12), sent only when it changes. Report `buffering` once it has lasted 2 s. |
| `hold.release` | `{}` | `playback.toggle` | "Resume anyway" while the screen waits for someone. Those buffering now aren't waited for again until they recover. `play` while held does the same. |
| `ready.start` | `{}` | `screen.ready_check` | Starts a 30 s ready check. The starter counts as ready. |
| `ready.answer` | `{ id, ready }` | joined | Answer the current ready check. |
| `play` | `{}` | `playback.toggle` | Scheduled start: `at = now + lead`. |
| `pause` | `{}` | `playback.toggle` | Position frozen at the theatre's expected position. |
| `seek` | `{ to }` | `playback.seek` | Keeps play/pause state. |
| `load` | `NewItem` | `playlist.add` / `playlist.add_external` (url) | "Open now": inserts after the current item, makes it current, paused at 0. |
| `playlist.add` | `{ items: NewItem[], at? }` | `playlist.add` (local) / `playlist.add_external` (url) | Inserts at index `at` (default: end). If nothing is current, the first new item becomes current. At most 200 items. |
| `playlist.remove` | `{ id }` | `playlist.remove` | Removing the current item moves on to the next one (else the previous), keeping play/pause. |
| `playlist.move` | `{ id, to }` | `playlist.reorder` | Moves the item to index `to`. |
| `playlist.play` | `{ id }` | `playback.skip` | Jumps to that item and plays it from 0 (scheduled start). |
| `skip` | `{ direction: "next"\|"previous" }` | `playback.skip` | Errors at either end; there is no wrap-around. |
| `item.ended` | `{ id }` | joined | Your player reached the end of the current **YouTube** item. The screen moves on once everyone present has sent it (or the host skips). Ignored for other kinds. |
| `item.tracks` | `{ id, audio?, subtitle? }` | `tracks.control` | Feature `tracks.control`: the tracks chosen for everyone for one item (§4.6). Each part omitted = unchanged, `null` = cleared, else `{ default?, allowed? }`. Everyone gets `playlist` (and `item` if it is current) and a chat line. 10 a minute (`rate_limited`). |
| `item.duration` | `{ id, duration }` | host or acting host | A link's length in seconds, once the host's player knows it, for an item whose `duration` is `null`; then the screen can end it and move on. Ignored when the length is already known. |
| `reanchor` | `{ position, at }` | — | **Ignored** (since 2026-12-01; older clients still send it). The timeline moves only on play, pause, seek and item changes; every player, the host's too, follows it. |
| `roles.create` | `{ name, colour, permissions, position? }` | `roles.manage` | New role ranked below your own (default: just above the highest role you can manage). |
| `roles.update` | `{ id, name?, colour?, permissions?, position? }` | `roles.manage` | Roles below your own. Co-host is fixed; for Viewer only `permissions` can change. |
| `roles.delete` | `{ id }` | `roles.manage` | Custom roles below your own. Removed from everyone. |
| `roles.assign` | `{ viewer, role, assigned }` | `roles.assign` | Custom role below your own, to a viewer ranked below you. |
| `viewer.overrides` | `{ viewer, allow, deny }` | `roles.manage` | Replaces that viewer's per-viewer overrides. Target ranked below you. |
| `viewer.mute` | `{ viewer, muted }` | `viewers.mute` | Chat mute. Target ranked below you. |
| `viewer.kick` | `{ viewer }` | `viewers.kick` | Disconnects them (`kicked`); they can rejoin. |
| `viewer.ban` | `{ viewer }` | `viewers.ban` | Disconnects them (`banned`) and bans their token for the screen's lifetime. |
| `cohosts.set` | `{ viewers }` | host only | Co-hosts in priority order (first = takes over first). |
| `host.transfer` | `{ viewer }` | host only | New host must be present. The old host becomes co-host #1. |
| `screen.close` | `{}` | host only | Everyone gets `closed`; the screen is deleted. |
| `settings.update` | `{ name?, visibility?, password?, hidden?, maxViewers?, showDevices?, autoAdvance?, bufferingPolicy?, showNowPlaying?, youtubeQuality? }` | `screen.settings` | Going private needs a password (new, or the existing one). Going public clears password and hidden. Viewers already in keep their place. `showNowPlaying` (feature `lobby.nowPlaying`, default `false`) shows the current item's title in the lobby while the screen is public. `youtubeQuality` (feature `youtube.quality`, default `1080`): one of 144, 240, 360, 480, 720, 1080, 1440, 2160, 4320 or `"auto"`. |
| `code.regenerate` | `{}` | `screen.invite` | New code. The old code and links stop working at once for anyone new. Connected viewers aren't affected, and members can still reconnect with the old one. Only `screen.invite` holders get the new code (§4.5). |
| `leave` | `{}` | joined | Explicit leave: no reconnect grace. |
| `chat.send` | `{ text }` | `chat.send`, not muted | 1–500 characters (newlines kept, control characters dropped). 5 messages per 5 s, shared with GIFs. |
| `chat.gif` | `{ url, width?, height?, title? }` | `chat.gif`, not muted | `https` URL from an allow-listed GIF service (GIPHY, Tenor, KLIPY media hosts). The client searches the provider itself. |
| `subs.unshare` | `{ id }` | the sharer, or `subtitles.share` and ranked above them | Removes a shared subtitle file. |
| `react` | `{ emoji }` | `chat.react`, not muted | One emoji (feature `react.emoji`; before it, only the legacy 👍 ❤️ 😂 😮 😢 🔥 👏 🎉, which stay valid). At most 32 UTF-16 code units, and exactly one of: Extended_Pictographic pieces, each with an optional U+FE0F, skin tone (U+1F3FB–1F3FF) or tag sequence ending U+E007F, joined by U+200D; a flag (two regional indicators); a keycap (`#`, `*` or 0–9, optional U+FE0F, U+20E3). Text, digits alone, whitespace and two emoji side by side are refused (`bad_request`, "a reaction must be one emoji"). Broadcast to everyone, never stored. 10 per 5 s. |

**Permissions** are checked by the theatre on every message (wiki docs §8). You can't grant permissions you don't have yourself,
and you can only act on roles and viewers ranked strictly **below** you: host 1000, co-host and acting host 900, custom roles
1–899, Viewer 0. The acting host has every permission, but host-only actions stay with the host.

### 4.2 Theatre → client

| Type | Data | When |
|---|---|---|
| `welcome` | `{ self, screen, viewers, roles, coHosts, playlist, chat, subs, ready, hold, item, anchor, serverTime, features }` | Reply to a successful `hello`. `features` is the same list as in `/info`. |
| `pong` | `{ t0, ts }` | Reply to `ping`. `ts` is theatre time when it was handled. |
| `anchor` | `Anchor` | Any timeline change |
| `item` | `Item \| null` | Current item changed, or its length or tracks for everyone |
| `playlist` | `Item[]` | Items added, removed or reordered, or an item's length or tracks for everyone changed |
| `chat` | `ChatMessage` | A text, GIF or system message. The last 100 are kept and sent to late joiners in `welcome.chat`. |
| `react` | `{ from, name, emoji }` | Someone reacted. `emoji` may be any emoji (`react.emoji`): show it as text, never look it up in a fixed list. |
| `subs` | `SubMeta[]` | Subtitles were shared or removed |
| `hold` | `string[] \| null` | Names the screen is waiting for under `bufferingPolicy: "wait"`, or `null` when it isn't waiting |
| `ready` | `ReadyCheck \| null` | A ready check started, got an answer, or finished (`done`) |
| `viewers` | `ViewerInfo[]` | Anyone joins or leaves, or their RTT, buffering, roles, co-host status or permissions change |
| `roles` | `Role[]` | Roles were created, edited or deleted |
| `screen` | `ScreenInfo` | Settings or code changed, or you gained or lost `screen.invite`. Per viewer (§4.5). |
| `cohosts` | `{ id, name }[]` | The co-host list changed. Priority order, **including co-hosts who aren't present** (viewer lists only show who is online). |
| `error` | `{ code, message }` | Rejected message. Fatal errors are followed by a close with code `4001`. |

### 4.3 Shared types

```ts
Anchor     = { itemId: string|null, state: "playing"|"paused", position: number, rate: number, at: number, seq: number }
Item       = { id: string, kind: "local"|"url"|"youtube", name: string, duration: number|null, url?: string,
               tracks?: ItemTracks }  // feature tracks.control (§4.6); absent while nothing is set
ViewerInfo = { id: string, name: string, device: Device|null, isHost: boolean, rtt: number|null, buffering: boolean,
               roles: string[],          // custom role ids
               coHost: number|null,      // 1-based co-host priority
               actingHost: boolean,      // standing in for the absent host
               muted: boolean,           // chat-muted
               allow: Permission[],      // per-viewer overrides: deny beats allow beats roles
               deny: Permission[],
               permissions: Permission[], // effective, computed by the theatre
               connected: boolean,        // false while in the 60 s reconnect grace period
               status: "sync"|"catching"|"buffering"|"mismatch"|"waiting"|"nofile"
             }
ReadyCheck = { id: number, by: string, deadline: number, answers: { [viewerId]: boolean }, done: boolean }
ScreenInfo = { code: string,             // per viewer, never empty: see §4.5
               name: string, visibility: "public"|"private", hidden: boolean, maxViewers: number, showDevices: boolean,
               autoAdvance: boolean, bufferingPolicy: "keep"|"wait",
               showNowPlaying: boolean,   // the lobby shows the current item's title (public screens). Absent on older theatres: false
               youtubeQuality: 144|240|360|480|720|1080|1440|2160|4320|"auto" }  // feature youtube.quality; default 1080. Absent on older theatres
NewItem    = { kind: "local"|"url"|"youtube", name: string, duration: number|null, url?: string }   // local: file name only, never a path
// youtube: any YouTube video link or id; stored as https://www.youtube.com/watch?v=<id>. Needs playlist.add_external.
SubMeta    = { id: string, itemId: string, name: string, format: "srt"|"vtt"|"ass"|"ssa", size: number, from: string, fromName: string }
ChatMessage = { id: number, at: number, kind: "text"|"gif"|"system", from: string|null, name: string|null,
                text: string|null, gif: { url, width, height, title }|null }
// `name` is the sender's name when they sent it: a later name.set doesn't change past messages, so group by `from`.
// SubMeta.fromName, ReadyCheck.by and react's `name` are also as they were at the time; `hold` and co-host names are current.
// System messages: joins, leaves, kicks, bans, co-host and role changes, host transfer, acting host, now playing.
Role       = { id: string, name: string, colour: string|null, position: number, permissions: Permission[], builtin: boolean }
Permission = "playback.toggle" | "playback.seek" | "playback.skip" | "playlist.add" | "playlist.add_external"
           | "playlist.remove" | "playlist.reorder" | "subtitles.share" | "tracks.control" | "screen.ready_check" | "screen.settings"
           | "screen.invite" | "chat.send" | "chat.gif" | "chat.react" | "viewers.mute" | "viewers.kick"
           | "viewers.ban" | "roles.assign" | "roles.manage"
```

Built-in roles: `cohost` (position 900, every permission, fixed) and `viewer` (position 0, everyone has it; by default
`chat.send`, `chat.gif`, `chat.react`). The host isn't a role: it is whoever holds the owner token.

`device` is `null` when the screen's **Show devices** setting is off.

**Expected position** (all clients compute this locally):
```
E(now) = position                                   if state = paused, or now <= at
E(now) = position + rate × (now − at) / 1000        otherwise
```
Clients ignore an anchor whose `seq` is lower than the last one they applied.

### 4.4 Error codes

`bad_request` · `update_required` · `not_found` · `forbidden` · `wrong_password` · `full` · `banned` · `kicked` · `rate_limited` · `closed`

`hello` is checked in this order (wiki docs §6.4), and the first failure is the answer: `protocol` below `minProtocol`
(`update_required`), banned (`banned`), a retired code and not a member (`not_found`), then, for a private screen and
someone who is neither the host nor a member, too many wrong passwords (`rate_limited`) and the password
(`wrong_password`), then capacity (`full`: connected viewers plus seats held for reconnecting ones reach `maxViewers`;
never for the host). So only someone with the password learns that a private screen is full.

`rate_limited` on `hello` means too many wrong passwords: 5 per token per minute, 30 per screen per minute.
`not_found` on `hello` means the connection used a retired code and you aren't a member of that screen.

Other limits: each connection may send bursts of 40 messages, refilling at 8 per second. Excess messages get `rate_limited` and are dropped, and a connection that keeps flooding is closed. `POST /screens` allows 30 screens per address per 10 minutes (`429 rate_limited`); only a salted hash of the address is kept. `GET /info` also returns `deployedAt`, the deployment's timestamp.

### 4.5 Who gets the invite code (feature `invite.permission`)

`screen.invite` lets a viewer see, share and regenerate the code and link (wiki docs §8.1). The theatre sends
`screen` (and `welcome.screen`) **per viewer**:

- With `screen.invite` (the host, the acting host, co-hosts, or a role or override granting it), `code` is the screen's current code.
- Without it, `code` is the code you already have: the one you connected with, or the last one you were given while
  you had the permission. It is **never a newer one**, so after `code.regenerate` only `screen.invite` holders learn
  the new code.
- Gaining or losing the permission (roles, overrides, co-hosts, a host transfer, the acting host changing) sends you
  `screen` again at once, after the `viewers` message that shows the change.

`code` is never empty, absent or `null`. Every client uses it to reconnect (`/screens/<code>/ws`) and for subtitles
(`/screens/<code>/subs`), and the released clients (Windows 0.3.0, Android 0.3.3) would fail on anything else: C#'s
`Uri.EscapeDataString(null)` throws, Kotlin's `code: String` has no default, and `""` routes to nothing. A retired
code keeps routing for members (§2), so keep using `screen.code` for those requests as before.

**Clients:** show the code, the invite link, its copy buttons and **New code** only when `self.permissions` includes
`screen.invite`, and don't show the code anywhere else for anyone without it. The check is the same with older
theatres, which sent everyone the current code.

### 4.6 Tracks for everyone (feature `tracks.control`)

Per playlist item, a holder of `tracks.control` sets for audio and for subtitles a **default** (everyone switches to it
now, over their own pick) and/or a **lock** (`allowed`: viewers may only pick from it). Product rules, the matching
rule and what each client shows are in wiki docs §13.8 and the Reference-Subtitles-View-and-Storage page (§3.4).

```ts
// item.tracks data (client → theatre)
{ id: string,
  audio?:    { default?: Track|null, allowed?: Track[]|null } | null,
  subtitle?: { default?: Track|"off"|null, allowed?: (Track|"off")[]|null } | null }
Track      = { index: number,      // 1-999: 1-based among that kind's tracks that come with the video, in the setter's copy
               lang?: string,      // language tag: letters, then -subtags; at most 16 (en, jpn, pt-BR)
               title?: string,     // 1-100 after cleaning
               codec?: string,     // at most 32 of A-Z a-z 0-9 . _ + - (aac, eac3, subrip)
               channels?: number,  // audio only, 1-64
               forced?: boolean }  // subtitles only
// "external": true is refused; unknown fields are dropped. Empty strings and null count as absent.
// allowed: 1-32 entries, no index (or "off") twice; a default must be among them. A part with neither is a clear.

// Item.tracks (theatre → client), in playlist, item and welcome
ItemTracks  = { audio: TrackPolicy|null, subtitle: TrackPolicy|null }
TrackPolicy = { default: Track|"off"|null, allowed: (Track|"off")[]|null,
                rev: number,   // one counter per screen: a part with a higher rev than you applied is a new setting
                by: string }   // the setter's name at the time
```

- Each part sent as an object gets a new `rev`, even when it is the same choice (that is how a host puts everyone back
  on the default); the other part keeps its `rev`. Apply a part's default when its `rev` is higher than the one you
  applied for that item; a re-sent playlist with the same `rev` changes nothing.
- Errors are `bad_request` in plain words naming the field, e.g. `subtitle.allowed[2].lang must be a language tag such
  as en, jpn or pt-BR (at most 16 characters)`, `audio.default must be one of the allowed tracks`; `forbidden`
  without the permission; `not_found` "no such item"; `rate_limited` after 10 in a minute. All items' `tracks`
  together may hold at most 200,000 characters of JSON ("this screen holds too many track choices; clear some on
  other items first").
- Chat: "*name* changed the audio track for *item*" (or "the subtitles", or "the audio track and subtitles").

## 5. Typical flows

**Create and host:** `POST /screens`, then open the WebSocket and send `hello{claim}`. The theatre replies `welcome` with `self.isHost = true`. The host then sends `load` and `play`.

**Reconnect (§6.4):** a viewer whose connection drops (without `leave`) stays in the list with `connected: false` for
60 s and keeps their seat. Reconnecting with the same token restores everything, and no password is needed. Kicked or
banned viewers get no grace.

**End of an item (§14.12):** the theatre knows the current item's duration (the host's file is the reference), so it
schedules the end itself on its alarm. Playback continues even if the host is away. With `autoAdvance`, the next item starts
at 0 with a scheduled start. Otherwise, or at the last item, playback pauses exactly at the end.

**Wait for everyone (§14.10):** with `bufferingPolicy: "wait"`, a viewer reporting `buffering` pauses the anchor at
`E(now)` and the theatre broadcasts `hold`. When nobody is buffering any more, it resumes with a scheduled start.

**Host away (§7.2):** when the host disconnects, the highest-priority co-host who is present becomes acting host
(`actingHost: true`) and the timeline authority (it re-anchors). When the host reconnects with the same token, it takes back
control at once. If the host and all co-hosts are away for 15 minutes, the screen closes.

**Join:** `GET /resolve/<code>` gives the `screenId`. The client derives its token, opens the WebSocket, sends `hello{password?}` and receives `welcome`. It then runs a clock-sync burst (8 × `ping`) and catches up from `anchor`.
