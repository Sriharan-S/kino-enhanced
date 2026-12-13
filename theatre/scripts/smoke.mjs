// End-to-end smoke test against a running theatre (default: local `npm run dev`).
// Usage: node scripts/smoke.mjs [baseUrl] [--slow]    (--slow adds a ~65 s reconnect-grace expiry check)
import { createHmac, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { gunzipSync, gzipSync } from "node:zlib";

const BASE = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "http://127.0.0.1:8787";
const WS_BASE = BASE.replace(/^http/, "ws");

const token = (secret, screenId) => createHmac("sha256", secret).update(screenId).digest("hex");

async function http(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

/** Minimal client: collects messages and lets tests await a given type. */
function connect(code) {
  const ws = new WebSocket(`${WS_BASE}/screens/${code}/ws`);
  const inbox = [];
  const waiters = [];
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(e.data);
    const i = waiters.findIndex((w) => w.type === msg.type && w.pred(msg.data));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg.data);
    else inbox.push(msg);
  });
  const opened = new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
  return {
    opened,
    ws,
    send: (type, data = {}) => ws.send(JSON.stringify({ type, data })),
    next(type, pred = () => true, timeoutMs = 3000) {
      const i = inbox.findIndex((m) => m.type === type && pred(m.data));
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0].data);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), timeoutMs);
        waiters.push({ type, pred, resolve: (d) => (clearTimeout(t), resolve(d)) });
      });
    },
    close: () => ws.close(),
  };
}

const step = (name) => console.log(`✓ ${name}`);

// --- /info
const info = await http("GET", "/info");
assert.equal(info.status, 200);
assert.equal(info.body.protocol, 1);
// §4.3: ok, degraded (Durable Object calls failing, or drained with THEATRE_STATUS) or quota_exhausted (C-1.4).
assert.ok(["ok", "degraded", "quota_exhausted"].includes(info.body.status), `unknown status ${info.body.status}`);
if (info.body.status !== "ok") console.warn(`! status is ${info.body.status}: clients won't create screens here`);
step(`info: theatre "${info.body.name}" (${info.body.id}), status ${info.body.status}`);

// --- create public screen
const created = await http("POST", "/screens", { name: "Smoke test", visibility: "public" });
assert.equal(created.status, 201);
const { code, screenId, claim } = created.body;
assert.match(code, /^[0-9A-HJKMNP-TV-Z]{6}$/);
step(`created screen ${code}`);

// --- host joins with claim
const hostSecret = randomBytes(32);
const host = connect(code);
await host.opened;
host.send("hello", { protocol: 1, token: token(hostSecret, screenId), name: "Host", device: "windows", claim });
const hw = await host.next("welcome");
assert.equal(hw.self.isHost, true);
step("host joined and owns the screen");

// --- clock ping
const t0 = performance.now();
host.send("ping", { t0 });
const pong = await host.next("pong");
assert.equal(pong.t0, t0);
assert.ok(Math.abs(pong.ts - Date.now()) < 5000);
step(`ping/pong rtt=${(performance.now() - t0).toFixed(1)}ms`);

// --- resolve + viewer joins
const resolved = await http("GET", `/resolve/${code.toLowerCase()}`);
assert.equal(resolved.body.screenId, screenId);
const viewer = connect(code);
await viewer.opened;
const viewerSecret = randomBytes(32);
viewer.send("hello", { protocol: 1, token: token(viewerSecret, screenId), name: "Viewer", device: "web" });
const vw = await viewer.next("welcome");
assert.equal(vw.self.isHost, false);
await host.next("viewers", (list) => list.length === 2);
step("viewer joined; host sees 2 viewers");

// --- lobby lists it
const lobby = await http("GET", "/lobby");
const listed = lobby.body.screens.find((s) => s.code === code);
assert.ok(listed, "screen listed in lobby");
assert.equal(listed.viewers, 2);
assert.equal(listed.host, "Host");
step("lobby lists the screen with 2 viewers");

// --- host loads + plays; both receive the scheduled anchor
host.send("load", { kind: "local", name: "EP 01.mkv", duration: 1420.5 });
const item = await viewer.next("item");
assert.equal(item.name, "EP 01.mkv");
host.send("play");
const a1 = await viewer.next("anchor", (a) => a.state === "playing");
const a1h = await host.next("anchor", (a) => a.state === "playing");
assert.equal(a1.seq, a1h.seq);
assert.ok(a1.at > Date.now() - 1000, "scheduled start time is current");
step(`play → anchor seq=${a1.seq} at=+${a1.at - pong.ts}ms (scheduled start)`);

// --- viewer may not control
viewer.send("pause");
const err = await viewer.next("error");
assert.equal(err.code, "forbidden");
step("viewer pause rejected (forbidden)");

// --- seek + pause
host.send("seek", { to: 600 });
const a2 = await viewer.next("anchor", (a) => a.position === 600);
assert.equal(a2.state, "playing");
host.send("pause");
const a3 = await viewer.next("anchor", (a) => a.state === "paused" && a.seq > a2.seq);
assert.ok(a3.position >= 600 && a3.position < 610);
step(`seek/pause → paused at ${a3.position.toFixed(2)}s`);

// --- private screen requires password; hidden ones are not listed
const priv = await http("POST", "/screens", { name: "Secret", visibility: "private", password: "popcorn", hidden: true });
assert.equal(priv.status, 201);
const p1 = connect(priv.body.code);
await p1.opened;
p1.send("hello", { protocol: 1, token: token(randomBytes(32), priv.body.screenId), name: "Eve", device: "web", password: "nope" });
assert.equal((await p1.next("error")).code, "wrong_password");
const p2 = connect(priv.body.code);
await p2.opened;
p2.send("hello", { protocol: 1, token: token(randomBytes(32), priv.body.screenId), name: "Pat", device: "android", password: "popcorn" });
await p2.next("welcome");
const lobby2 = await http("GET", "/lobby");
assert.ok(!lobby2.body.screens.some((s) => s.code === priv.body.code), "hidden private screen not listed");
step("private screen: wrong password rejected, right password accepted, hidden from lobby");

// --- a password created with spaces at either end works as typed (create trims, as join does)
const spaced = await http("POST", "/screens", { name: "Spaced", visibility: "private", password: "  popcorn " });
assert.equal(spaced.status, 201);
const p3 = connect(spaced.body.code);
await p3.opened;
p3.send("hello", { protocol: 1, token: token(randomBytes(32), spaced.body.screenId), name: "Sam", device: "web", password: "popcorn" });
await p3.next("welcome");
p3.close();
step("private screen: a password with spaces at either end is trimmed when created");

// --- old protocol rejected
const old = connect(code);
await old.opened;
old.send("hello", { protocol: 0, token: token(randomBytes(32), screenId), name: "Old", device: "linux" });
assert.equal((await old.next("error")).code, "update_required");
step("protocol 0 client gets update_required");

// --- flood protection: a burst far beyond normal use is refused (the connection survives)
const flood = connect(code);
await flood.opened;
flood.send("hello", { protocol: 1, token: token(randomBytes(32), screenId), name: "Flood", device: "web" });
await flood.next("welcome");
for (let i = 0; i < 60; i++) flood.send("ping", { t0: i });
assert.equal((await flood.next("error", (e) => e.code === "rate_limited")).code, "rate_limited");
await flood.next("pong"); // the connection still works
flood.send("leave");
flood.close();
step("60 messages at once: the excess is refused with rate_limited");

// --- wrong-password rate limit (5 per token per minute)
const limitedSecret = randomBytes(32);
let lastCode;
for (let i = 0; i < 6; i++) {
  const c = connect(priv.body.code);
  await c.opened;
  c.send("hello", { protocol: 1, token: token(limitedSecret, priv.body.screenId), name: "Guess", device: "web", password: `guess${i}` });
  lastCode = (await c.next("error")).code;
  c.close();
}
assert.equal(lastCode, "rate_limited");
step("6th wrong password in a minute is rate limited");

for (const c of [p1, p2, old]) c.close();

// ================================ Roles & permissions =====================================

/** Joins `code` as a new or returning device; resolves with [client, welcome]. */
async function join(screenCode, sid, secret, name, extra = {}) {
  const c = connect(screenCode);
  await c.opened;
  c.send("hello", { protocol: 1, token: token(secret, sid), name, device: "windows", ...extra });
  return [c, await c.next("welcome")];
}
const me = (list, id) => list.find((v) => v.id === id);

const viewerId = vw.self.id;

// --- a custom role grants exactly its permissions
host.send("roles.create", { name: "DJ", colour: "#3d8be8", permissions: ["playback.toggle"], position: 5 });
const rolesMsg = await viewer.next("roles", (rs) => rs.some((r) => r.name === "DJ"));
const dj = rolesMsg.find((r) => r.name === "DJ");
host.send("roles.assign", { viewer: viewerId, role: dj.id, assigned: true });
const withDj = await viewer.next("viewers", (l) => me(l, viewerId)?.roles.includes(dj.id));
assert.ok(me(withDj, viewerId).permissions.includes("playback.toggle"));
viewer.send("play");
await viewer.next("anchor", (a) => a.state === "playing" && a.seq > a3.seq);
viewer.send("seek", { to: 10 });
assert.equal((await viewer.next("error")).code, "forbidden");
step("role DJ lets the viewer play, but not seek");

// --- no privilege escalation
viewer.send("roles.create", { name: "Nope", permissions: [] });
assert.equal((await viewer.next("error")).code, "forbidden"); // no roles.manage
host.send("viewer.overrides", { viewer: viewerId, allow: ["roles.manage"], deny: [] });
await viewer.next("viewers", (l) => me(l, viewerId)?.permissions.includes("roles.manage"));
viewer.send("roles.create", { name: "Banhammer", permissions: ["viewers.ban"] });
assert.match((await viewer.next("error")).message, /don't have/);
viewer.send("roles.update", { id: dj.id, permissions: ["playback.toggle", "playback.seek"] });
assert.equal((await viewer.next("error")).code, "forbidden"); // DJ is not below the viewer's own rank
viewer.send("roles.create", { name: "Helper", permissions: ["chat.send"] });
const helper = (await host.next("roles", (rs) => rs.some((r) => r.name === "Helper"))).find((r) => r.name === "Helper");
assert.ok(helper.position < dj.position, "created below the creator's own rank");
step("viewers can't grant what they lack or edit roles at their own rank");

// --- co-host handover (§7.2) and the host's return (§7.4)
const carolSecret = randomBytes(32);
const [carol, carolWelcome] = await join(code, screenId, carolSecret, "Carol");
const carolId = carolWelcome.self.id;

// --- overrides: keeping an allow someone else granted is fine; adding one you lack isn't
host.send("viewer.overrides", { viewer: carolId, allow: ["viewers.ban"], deny: [] });
await viewer.next("viewers", (l) => me(l, carolId)?.allow.includes("viewers.ban"));
viewer.send("viewer.overrides", { viewer: carolId, allow: ["viewers.ban"], deny: ["chat.send"] });
await viewer.next("viewers", (l) => me(l, carolId)?.allow.includes("viewers.ban") && me(l, carolId)?.deny.includes("chat.send"));
viewer.send("viewer.overrides", { viewer: carolId, allow: ["viewers.ban", "viewers.kick"], deny: [] });
assert.match((await viewer.next("error")).message, /don't have/);
host.send("viewer.overrides", { viewer: carolId, allow: [], deny: [] });
await carol.next("viewers", (l) => me(l, carolId)?.allow.length === 0 && me(l, carolId)?.deny.length === 0);
step("overrides keep an allow someone else granted, but add none you lack");
host.send("cohosts.set", { viewers: [carolId] });
await carol.next("viewers", (l) => me(l, carolId)?.coHost === 1);
host.close();
const acting = await carol.next("viewers", (l) => me(l, carolId)?.actingHost === true);
assert.ok(
  acting.some((v) => v.isHost && v.connected === false),
  "host shown as reconnecting",
);
carol.send("seek", { to: 42 });
await viewer.next("anchor", (a) => a.position === 42);
const [host2, hw2] = await join(code, screenId, hostSecret, "Host");
assert.equal(hw2.self.isHost, true);
await carol.next("viewers", (l) => me(l, carolId)?.actingHost === false && l.some((v) => v.isHost));
step("host leaves → co-host becomes acting host and can seek; host returns and takes over");

// --- hierarchy: a co-host can't act on the host or use host-only actions
carol.send("viewer.kick", { viewer: hw2.self.id });
assert.equal((await carol.next("error")).code, "forbidden");
carol.send("cohosts.set", { viewers: [] });
assert.equal((await carol.next("error")).code, "forbidden");
step("co-host can't kick the host or change co-hosts");

// --- kick (can rejoin, keeps roles) and ban (can't)
host2.send("viewer.kick", { viewer: viewerId });
assert.equal((await viewer.next("error")).code, "kicked");
const [viewer2, vw2] = await join(code, screenId, viewerSecret, "Viewer");
assert.ok(vw2.self.roles.includes(dj.id), "roles survive a kick");
host2.send("viewer.ban", { viewer: viewerId });
assert.equal((await viewer2.next("error")).code, "banned");
const banned = connect(code);
await banned.opened;
banned.send("hello", { protocol: 1, token: token(viewerSecret, screenId), name: "Viewer", device: "windows" });
assert.equal((await banned.next("error")).code, "banned");
step("kicked viewer can rejoin with roles intact; banned viewer can't");

// --- reconnect grace (§6.4) and explicit leave
const daveSecret = randomBytes(32);
const [dave, daveWelcome] = await join(code, screenId, daveSecret, "Dave");
const daveId = daveWelcome.self.id;
dave.close(); // connection drops (no leave)
await host2.next("viewers", (l) => me(l, daveId)?.connected === false);
const [dave2] = await join(code, screenId, daveSecret, "Dave");
await host2.next("viewers", (l) => me(l, daveId)?.connected === true);
dave2.send("leave");
await host2.next("viewers", (l) => !me(l, daveId));
step("dropped viewer shows as reconnecting and gets their seat back; leave removes them at once");

// --- screen settings (§6.3) and code regeneration (§11)
viewer2.close();
const eveSecret0 = randomBytes(32);
const [eve, eveWelcome] = await join(code, screenId, eveSecret0, "Eve");
eve.send("settings.update", { name: "Hacked" });
assert.equal((await eve.next("error")).code, "forbidden");
host2.send("settings.update", { visibility: "private" });
assert.match((await host2.next("error")).message, /password/);
host2.send("settings.update", { name: "Renamed", visibility: "private", password: "letmein", maxViewers: 8, showDevices: false });
const renamed = await eve.next("screen", (sc) => sc.name === "Renamed");
assert.equal(renamed.visibility, "private");
assert.equal(renamed.maxViewers, 8);
await eve.next("viewers", (l) => l.every((v) => v.device === null));
assert.equal((await http("GET", `/resolve/${code}`)).body.requiresPassword, true);
host2.send("settings.update", { visibility: "public" });
await eve.next("screen", (sc) => sc.visibility === "public");
step("settings: viewers can't change them; host renames, goes private (password required), hides devices, goes public");

host2.send("code.regenerate");
const recoded = await host2.next("screen", (sc) => sc.code !== code);
// Eve has no screen.invite: her screen info keeps the code she joined with, never the new one (C-6.11).
assert.equal((await eve.next("screen")).code, code, "a viewer without screen.invite doesn't get the new code");
assert.equal((await http("GET", `/resolve/${code}`)).status, 404, "old code stops working");
assert.equal((await http("GET", `/resolve/${recoded.code}`)).body.screenId, screenId);
step(`code regenerated ${code} → ${recoded.code}; old code no longer resolves; only screen.invite holders get the new one`);
void eveWelcome;

// --- playlist (§13) and auto-advance (§14.12)
eve.send("playlist.add", { items: [{ kind: "local", name: "Nope.mkv", duration: 10 }] });
assert.equal((await eve.next("error")).code, "forbidden");
host2.send("playlist.add", {
  items: [
    { kind: "local", name: "Short A.mkv", duration: 3 },
    { kind: "local", name: "Long B.mkv", duration: 600 },
    { kind: "url", name: "Clip C", duration: null, url: "https://example.com/c.mp4" },
  ],
});
const pl = await eve.next("playlist", (l) => l.some((i) => i.name === "Clip C"));
const [A, B, C] = ["Short A.mkv", "Long B.mkv", "Clip C"].map((n) => pl.find((i) => i.name === n));
assert.ok(!("path" in A), "only name and duration are shared");
step(`playlist: viewers can't add; host adds 3 items (${pl.length} total)`);

host2.send("playlist.play", { id: A.id });
await eve.next("anchor", (a) => a.itemId === A.id && a.state === "playing");
const advanced = await eve.next("anchor", (a) => a.itemId === B.id && a.state === "playing", 8000);
assert.equal(advanced.position, 0);
step("auto-advance: 3 s item ends on the theatre's alarm and the next one starts at 0");

host2.send("skip", { direction: "next" });
await eve.next("anchor", (a) => a.itemId === C.id && a.state === "playing");
// A link has no length until the host's player reports one (C-14.3); then the theatre can end it.
eve.send("item.duration", { id: C.id, duration: 2 });
assert.equal((await eve.next("error")).code, "forbidden"); // only the host or acting host
host2.send("item.duration", { id: C.id, duration: 2 });
await eve.next("item", (it) => it?.id === C.id && it.duration === 2);
const linkEnd = await eve.next("anchor", (a) => a.itemId === C.id && a.state === "paused", 8000);
assert.equal(linkEnd.position, 2);
step("item.duration: the host gives a link its length, and the screen ends it (the last item, so it stops there)");
host2.send("skip", { direction: "next" });
assert.match((await host2.next("error")).message, /last item/);
host2.send("playlist.move", { id: C.id, to: 0 });
await eve.next("playlist", (l) => l[0].id === C.id);
host2.send("playlist.remove", { id: C.id });
await eve.next("playlist", (l) => !l.some((i) => i.id === C.id));
// Order is now [C, EP 01, A, B]; removing current C must move on to the item after it.
const afterRemove = await eve.next("item", (it) => it?.name === "EP 01.mkv");
step(`skip, reorder and remove; removing the current item moves on to "${afterRemove.name}"`);

host2.send("settings.update", { autoAdvance: false });
await eve.next("screen", (sc) => sc.autoAdvance === false);
host2.send("playlist.play", { id: A.id });
await eve.next("anchor", (a) => a.itemId === A.id && a.state === "playing");
const stopped = await eve.next("anchor", (a) => a.itemId === A.id && a.state === "paused", 8000);
assert.equal(stopped.position, 3);
step("auto-advance off: playback stops exactly at the end of the item");

// --- chat, GIFs, reactions, system messages (§18)
eve.send("chat.send", { text: "  Popcorn ready?  " });
const said = await host2.next("chat", (m) => m.kind === "text" && m.from === eveWelcome.self.id);
assert.equal(said.text, "Popcorn ready?");
for (let i = 0; i < 4; i++) eve.send("chat.send", { text: `msg ${i}` });
eve.send("chat.send", { text: "one too many" });
assert.equal((await eve.next("error")).code, "rate_limited");
step("chat: text reaches everyone; the 6th message in 5 s is rate limited");

await new Promise((r) => setTimeout(r, 5200)); // let the rate window pass
eve.send("chat.gif", { url: "https://media.giphy.com/media/abc123/giphy.gif", width: 480, height: 270, title: "Popcorn" });
const gif = await host2.next("chat", (m) => m.kind === "gif");
assert.equal(gif.gif.width, 480);
eve.send("chat.gif", { url: "https://evil.example/x.gif" });
assert.equal((await eve.next("error")).code, "bad_request");
eve.send("react", { emoji: "🎉" });
assert.equal((await host2.next("react")).emoji, "🎉");
step("GIFs only from GIF services; reactions are broadcast");
if ((info.body.features ?? []).includes("react.emoji")) {
  eve.send("react", { emoji: "👨‍👩‍👧" });
  assert.equal((await host2.next("react")).emoji, "👨‍👩‍👧");
  eve.send("react", { emoji: "lol" });
  assert.equal((await eve.next("error")).code, "bad_request");
  step("react.emoji: any single emoji is broadcast; text is refused");
}

const [frank, frankWelcome] = await join(recoded.code, screenId, randomBytes(32), "Frank");
const history = frankWelcome.chat.map((m) => m.text);
assert.ok(history.includes("Popcorn ready?"), "late joiners get the history");
assert.ok(history.includes("Eve joined") && history.some((t) => t?.startsWith("Now playing:")), "system messages");
assert.ok(history.includes("Carol is now a co-host"));
host2.send("viewer.mute", { viewer: eveWelcome.self.id, muted: true });
await eve.next("viewers", (l) => me(l, eveWelcome.self.id)?.muted === true);
eve.send("chat.send", { text: "can you hear me" });
assert.match((await eve.next("error")).message, /muted/);
frank.close();
step(`history (${history.length} messages incl. joins, roles, now playing) reaches late joiners; muted viewers can't chat`);

// --- YouTube items (§14.13): everyone must finish before the screen moves on
eve.send("playlist.add", { items: [{ kind: "youtube", name: "Trailer", duration: null, url: "https://youtu.be/aqz-KE-bpKQ" }] });
assert.equal((await eve.next("error")).code, "forbidden"); // playlist.add_external
host2.send("playlist.add", {
  items: [{ kind: "youtube", name: "Trailer", duration: null, url: "https://youtu.be/aqz-KE-bpKQ?t=5" }],
  at: 0,
});
const ytList = await eve.next("playlist", (l) => l.some((i) => i.kind === "youtube"));
const yt = ytList.find((i) => i.kind === "youtube");
assert.equal(yt.url, "https://www.youtube.com/watch?v=aqz-KE-bpKQ");
host2.send("playlist.add", { items: [{ kind: "youtube", name: "Bad", duration: null, url: "https://evil.example/x" }] });
assert.equal((await host2.next("error")).code, "bad_request");
host2.send("settings.update", { autoAdvance: true });
host2.send("playlist.play", { id: yt.id });
await eve.next("anchor", (a) => a.itemId === yt.id && a.state === "playing");
for (const c of [host2, carol]) c.send("item.ended", { id: yt.id });
await new Promise((r) => setTimeout(r, 500));
assert.equal((await http("GET", `/resolve/${recoded.code}`)).status, 200);
eve.send("item.ended", { id: yt.id }); // the last one present
const afterYt = await eve.next("anchor", (a) => a.itemId !== yt.id && a.state === "playing");
assert.ok(afterYt.itemId, "moved on to the next item once everyone finished");
step("YouTube: link normalised, add_external needed, and the screen waits for everyone to finish");

// --- viewer sync status (§12), "wait for everyone" (§14.10), ready check (§14.14)
const eveId = eveWelcome.self.id;
host2.send("viewer.mute", { viewer: eveId, muted: false });
eve.send("status", { value: "catching" });
await host2.next("viewers", (l) => me(l, eveId)?.status === "catching");

host2.send("settings.update", { bufferingPolicy: "wait" });
await eve.next("screen", (sc) => sc.bufferingPolicy === "wait");
host2.send("playlist.play", { id: B.id }); // a long item, so it does not end during the test
const playingSeq = (await eve.next("anchor", (a) => a.state === "playing" && a.itemId === B.id)).seq;
eve.send("status", { value: "buffering" });
assert.deepEqual(await host2.next("hold", (h) => h !== null), ["Eve"]);
const heldSeq = (await host2.next("anchor", (a) => a.state === "paused" && a.seq > playingSeq)).seq;
eve.send("status", { value: "sync" });
await host2.next("hold", (h) => h === null);
const resumed = await host2.next("anchor", (a) => a.state === "playing" && a.seq > heldSeq);
assert.ok(resumed.at > Date.now() - 2000, "resumes with a scheduled start");
step("wait for everyone: a buffering viewer pauses the screen; it resumes when they're ready");

// Buffering again straight after the resume (the catch-up seek) doesn't pause everyone again: no pause/play loop.
let reheld = false;
const watchHold = (m) => m.type === "hold" && m.data !== null && (reheld = true);
host2.ws.addEventListener("message", (e) => watchHold(JSON.parse(e.data)));
eve.send("status", { value: "buffering" });
await new Promise((r) => setTimeout(r, 1500));
assert.equal(reheld, false, "no new hold within 10 s of an automatic resume");
eve.send("status", { value: "sync" });
step("no hold loop: buffering again within 10 s of a resume doesn't pause the screen again");
await new Promise((r) => setTimeout(r, 9000)); // the cooldown ends

eve.send("status", { value: "buffering" });
await host2.next("hold", (h) => h !== null);
host2.send("hold.release");
await host2.next("hold", (h) => h === null);
await host2.next("anchor", (a) => a.state === "playing" && a.seq > resumed.seq + 1);
eve.send("status", { value: "buffering" }); // still buffering: no new hold
await new Promise((r) => setTimeout(r, 400));
eve.send("status", { value: "sync" });
host2.send("settings.update", { bufferingPolicy: "keep" });
step("resume anyway: the host overrides, and that viewer isn't waited for again until they recover");

eve.send("ready.start");
assert.equal((await eve.next("error")).code, "forbidden");
host2.send("ready.start");
const rc = await eve.next("ready", (r) => r && !r.done);
eve.send("ready.answer", { id: rc.id, ready: true });
carol.send("ready.answer", { id: rc.id, ready: false });
const done = await host2.next("ready", (r) => r?.done === true);
assert.equal(done.answers[eveId], true);
await eve.next("chat", (m) => m.kind === "system" && /Ready check: 2 of 3 ready/.test(m.text));
step("ready check: everyone answers, the result goes to chat (2 of 3 ready)");

// --- shared subtitles (§17): HTTP upload/download with the per-screen token
const srt = "1\n00:00:01,000 --> 00:00:03,000\nHello, subtitles!\n";
const subsUrl = (q = "") => `${BASE}/screens/${recoded.code}/subs${q}`;
const upload = (secret, body, q) =>
  fetch(subsUrl(q), { method: "POST", headers: { Authorization: `Bearer ${token(secret, screenId)}` }, body });
const itemForSubs = pl.find((i) => i.name === "Long B.mkv");
const q = `?item=${itemForSubs.id}&format=srt&name=${encodeURIComponent("Long B.en.srt")}`;

assert.equal((await upload(randomBytes(32), gzipSync(srt), q)).status, 403, "strangers can't upload");
const eveSecret = eveSecret0;
assert.equal((await upload(eveSecret, gzipSync(srt), q)).status, 403, "viewers lack subtitles.share");
assert.equal((await upload(hostSecret, Buffer.from(srt), q)).status, 400, "must be gzip");
const up = await upload(hostSecret, gzipSync(srt), q);
assert.equal(up.status, 201);
const meta = await up.json();
const subsList = await eve.next("subs", (l) => l.some((x) => x.id === meta.id));
assert.equal(subsList.find((x) => x.id === meta.id).itemId, itemForSubs.id);
const dl = await fetch(subsUrl(`/${meta.id}`), { headers: { Authorization: `Bearer ${token(eveSecret, screenId)}` } });
assert.equal(dl.status, 200);
assert.equal(gunzipSync(Buffer.from(await dl.arrayBuffer())).toString(), srt);
assert.equal((await fetch(subsUrl(`/${meta.id}`))).status, 403, "download needs a member token");
await eve.next("chat", (m) => m.kind === "system" && m.text.includes("shared subtitles"));
eve.send("subs.unshare", { id: meta.id });
assert.equal((await eve.next("error")).code, "forbidden");
const up2 = await (await upload(hostSecret, gzipSync(srt), q)).json();
host2.send("playlist.remove", { id: itemForSubs.id });
await eve.next("subs", (l) => !l.some((x) => x.id === up2.id));
assert.equal((await fetch(subsUrl(`/${up2.id}`), { headers: { Authorization: `Bearer ${token(eveSecret, screenId)}` } })).status, 404);
step("subtitles: host uploads (gzip, token-checked), members download, viewers can't share or unshare, removed with their item");

// --- transfer ownership (§7.5) and close
host2.send("host.transfer", { viewer: carolId });
const transferred = await carol.next("viewers", (l) => me(l, carolId)?.isHost === true);
assert.equal(me(transferred, hw2.self.id).coHost, 1, "old host becomes top co-host");
carol.send("screen.close");
assert.equal((await host2.next("error")).code, "closed");
assert.equal((await http("GET", `/resolve/${recoded.code}`)).status, 404, "closed screen no longer resolves");
step("transfer makes Carol host (old host → co-host #1); she closes the screen");

for (const c of [host, viewer, viewer2, banned, carol, host2, dave, dave2, eve]) c.close();

/** Polls `fn` until it returns something truthy (the lobby is updated just after the screen's own messages). */
async function until(fn, what, timeoutMs = 10_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
const listing = async (c) => (await http("GET", "/lobby")).body.screens.find((s) => s.code === c);

// ================================ Invite code, now playing, names =================================

if (!(info.body.features ?? []).includes("invite.permission")) {
  console.log("\n(theatre without invite.permission / lobby.nowPlaying / name.set: skipping those checks)");
} else {
  // --- C-6.11: only screen.invite holders get the code; a retired code still routes members, not newcomers
  const inv = await http("POST", "/screens", { name: "Invite test", visibility: "public" });
  const c1 = inv.body.code;
  const invHostSecret = randomBytes(32);
  const [ih, ihw] = await join(c1, inv.body.screenId, invHostSecret, "Host", { claim: inv.body.claim });
  assert.deepEqual(ihw.features, info.body.features, "welcome lists the features /info does");
  assert.equal(ihw.screen.code, c1);
  const ivSecret = randomBytes(32);
  const [iv, ivw] = await join(c1, inv.body.screenId, ivSecret, "Vic");
  assert.equal(ivw.screen.code, c1, "a viewer has the code they joined with");
  ih.send("code.regenerate");
  const c2 = (await ih.next("screen", (sc) => sc.code !== c1)).code;
  assert.equal((await iv.next("screen")).code, c1, "the new code isn't sent to a viewer without screen.invite");
  iv.send("code.regenerate");
  assert.equal((await iv.next("error")).code, "forbidden");
  iv.close();
  const [iv2, iv2w] = await join(c1, inv.body.screenId, ivSecret, "Vic"); // reconnect through the retired code
  assert.equal(iv2w.screen.code, c1, "a member reconnects through the code they have");
  assert.equal((await http("GET", `/resolve/${c1}`)).status, 404, "the retired code doesn't resolve");
  const viaOld = (secret) =>
    fetch(`${BASE}/screens/${c1}/subs/s1`, { headers: { Authorization: `Bearer ${token(secret, inv.body.screenId)}` } });
  assert.equal((await viaOld(ivSecret)).status, 404, "a member's subtitle request reaches the screen (no such file)");
  assert.equal((await viaOld(randomBytes(32))).status, 403, "the screen, not the router, refuses a stranger");
  const stranger = connect(c1);
  await stranger.opened;
  stranger.send("hello", { protocol: 1, token: token(randomBytes(32), inv.body.screenId), name: "Mallory", device: "web" });
  assert.equal((await stranger.next("error")).code, "not_found", "newcomers can't join with a retired code");
  stranger.close();
  ih.send("viewer.overrides", { viewer: ivw.self.id, allow: ["screen.invite"], deny: [] });
  assert.equal((await iv2.next("screen")).code, c2, "gaining screen.invite sends the current code");
  ih.send("viewer.overrides", { viewer: ivw.self.id, allow: [], deny: [] });
  await iv2.next("screen", (sc) => sc.code === c2); // losing it sends screen info again (the code they already have)
  ih.send("code.regenerate");
  const c3 = (await ih.next("screen", (sc) => sc.code !== c2)).code;
  assert.equal((await iv2.next("screen")).code, c2, "after losing it, newer codes aren't sent");
  ih.send("cohosts.set", { viewers: [ivw.self.id] });
  assert.equal((await iv2.next("screen", (sc) => sc.code === c3)).code, c3, "becoming a co-host sends the current code");
  step("invite code: only screen.invite holders get it (and new ones); others keep theirs, which still reconnects them");

  // --- C-4.8: now playing in the lobby (host setting, off by default, public screens only)
  ih.send("load", { kind: "local", name: "Trailer.mkv", duration: 60 });
  await ih.next("item", (it) => it?.name === "Trailer.mkv");
  await until(async () => (await listing(c3))?.viewers === 2, "listing");
  assert.equal((await listing(c3)).nowPlaying, null, "off by default");
  ih.send("settings.update", { showNowPlaying: true });
  assert.equal((await ih.next("screen", (sc) => sc.showNowPlaying === true)).showNowPlaying, true);
  await until(async () => (await listing(c3))?.nowPlaying === "Trailer.mkv", "now playing in the listing");
  ih.send("load", { kind: "local", name: "Feature.mkv", duration: 600 });
  await until(async () => (await listing(c3))?.nowPlaying === "Feature.mkv", "the listing follows the item");
  ih.send("settings.update", { visibility: "private", password: "popcorn" });
  await until(async () => (await listing(c3))?.visibility === "private", "private listing");
  assert.equal((await listing(c3)).nowPlaying, null, "a private screen never shows it");
  ih.send("settings.update", { visibility: "public" });
  await until(async () => (await listing(c3))?.nowPlaying === "Feature.mkv", "public again");
  ih.send("settings.update", { showNowPlaying: false });
  await until(async () => (await listing(c3))?.nowPlaying === null, "turned off");
  step("now playing: off by default; the host turns it on; it follows the item; never on a private screen");

  // --- C-3.2: change the display name at any time
  iv2.send("name.set", { name: "  Victoria " });
  await ih.next("viewers", (l) => me(l, ivw.self.id)?.name === "Victoria");
  await ih.next("chat", (m) => m.kind === "system" && m.text === "Vic is now called Victoria");
  await ih.next("cohosts", (l) => l.some((c) => c.id === ivw.self.id && c.name === "Victoria")); // she's a co-host
  ih.send("name.set", { name: "Hostess" });
  await until(async () => (await listing(c3))?.host === "Hostess", "the host's new name in the lobby");
  iv2.send("name.set", { name: "" });
  assert.equal((await iv2.next("error")).code, "bad_request");
  for (const n of ["V1", "V2", "V3", "V4", "V5"]) iv2.send("name.set", { name: n });
  assert.equal((await iv2.next("error", (e) => e.code === "rate_limited")).code, "rate_limited");
  const [late, lateWelcome] = await join(c3, inv.body.screenId, randomBytes(32), "Late");
  assert.ok(lateWelcome.chat.some((m) => m.text === "Vic is now called Victoria"));
  assert.ok(
    lateWelcome.viewers.some((v) => v.id === ivw.self.id && v.name === "V4"),
    "the 5th change in a minute is refused",
  );
  step("display name: name.set renames at once for everyone (chat notice, lobby host name); limited to 5 a minute");

  ih.send("screen.close");
  for (const c of [ih, iv2, late]) c.close();
}

// ================================ Tracks for everyone, YouTube quality =================================

const features = info.body.features ?? [];
if (!features.includes("tracks.control")) {
  console.log("\n(theatre without tracks.control: skipping those checks)");
} else {
  // --- docs §13.8: a default and a lock per item, set by tracks.control holders, sent to everyone with a new rev
  const tr = await http("POST", "/screens", { name: "Tracks test", visibility: "public" });
  const [th] = await join(tr.body.code, tr.body.screenId, randomBytes(32), "Host", { claim: tr.body.claim });
  const [tv, tvw] = await join(tr.body.code, tr.body.screenId, randomBytes(32), "Tess");
  th.send("playlist.add", { items: [{ kind: "local", name: "EP 01.mkv", duration: 1420 }] });
  const ep = (await tv.next("playlist", (l) => l.length === 1))[0];
  await tv.next("item", (it) => it?.id === ep.id);
  const jpn = { index: 2, lang: "jpn", title: "Japanese", codec: "aac", channels: 2 };
  tv.send("item.tracks", { id: ep.id, audio: { default: jpn } });
  assert.equal((await tv.next("error")).message, "you don't have permission: tracks.control");
  th.send("item.tracks", { id: ep.id, audio: { default: jpn }, subtitle: { default: "off", allowed: ["off", { index: 1, lang: "en" }] } });
  const set = (await tv.next("playlist", (l) => l[0].tracks)).at(0).tracks;
  assert.deepEqual(set.audio.default, jpn);
  assert.deepEqual(set.subtitle.allowed, ["off", { index: 1, lang: "en" }]);
  assert.equal(set.audio.by, "Host");
  assert.equal((await tv.next("item", (it) => it?.tracks)).tracks.audio.rev, set.audio.rev, "the current item carries them too");
  await tv.next("chat", (m) => m.kind === "system" && m.text === "Host changed the audio track and subtitles for EP 01.mkv");
  th.send("item.tracks", { id: ep.id, audio: { default: jpn } }); // a re-send: everyone back on the default
  const again = (await tv.next("playlist", (l) => l[0].tracks?.audio?.rev > set.audio.rev))[0].tracks;
  assert.ok(again.subtitle.rev < again.audio.rev, "only the part sent gets a new rev");
  th.send("item.tracks", { id: ep.id, audio: { default: { index: 3 }, allowed: [{ index: 1 }] } });
  assert.equal((await th.next("error")).message, "audio.default must be one of the allowed tracks");
  th.send("item.tracks", { id: ep.id, audio: null, subtitle: null });
  await tv.next("playlist", (l) => !("tracks" in l[0]));
  const [late] = await join(tr.body.code, tr.body.screenId, randomBytes(32), "Late");
  th.send("item.tracks", { id: ep.id, subtitle: { default: { index: 1, lang: "en" } } });
  await late.next("playlist", (l) => l[0].tracks?.subtitle);
  step("tracks for everyone: only tracks.control holders set them; sent with the playlist and item, a new rev each time");

  // --- docs §15.6: the screen's YouTube quality
  if (features.includes("youtube.quality")) {
    const [, lw] = await join(tr.body.code, tr.body.screenId, randomBytes(32), "Lee");
    assert.equal(lw.screen.youtubeQuality, 1080, "1080 by default");
    tv.send("settings.update", { youtubeQuality: 480 });
    assert.equal((await tv.next("error")).code, "forbidden");
    th.send("settings.update", { youtubeQuality: 1000 });
    assert.match((await th.next("error")).message, /^youtubeQuality must be auto or one of/);
    th.send("settings.update", { youtubeQuality: 720 });
    assert.equal((await tv.next("screen", (sc) => sc.youtubeQuality === 720)).youtubeQuality, 720);
    th.send("settings.update", { youtubeQuality: "auto" });
    await tv.next("screen", (sc) => sc.youtubeQuality === "auto");
    step("YouTube quality: 1080 by default; set with screen.settings (144-4320 or auto) and sent to everyone");
  }
  void tvw;
  th.send("screen.close");
  for (const c of [th, tv, late]) c.close();
}

// --- (optional, ~65 s) reconnect grace expires on the alarm
if (process.argv.includes("--slow")) {
  const g = await http("POST", "/screens", { name: "Grace test", visibility: "public" });
  const [gh] = await join(g.body.code, g.body.screenId, randomBytes(32), "Host", { claim: g.body.claim });
  const [gv, gvw] = await join(g.body.code, g.body.screenId, randomBytes(32), "Leaver");
  await gh.next("viewers", (l) => l.length === 2);
  gv.close();
  await gh.next("viewers", (l) => me(l, gvw.self.id)?.connected === false);
  await gh.next("viewers", (l) => !me(l, gvw.self.id), 75_000);
  gh.send("screen.close");
  gh.close();
  step("reconnect grace expires after 60 s and the viewer is removed");
}

console.log("\nAll smoke checks passed.");
