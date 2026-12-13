// Contract tests against protocol/examples (C-2.3): every client example goes through the theatre's real validator, every
// server example is checked against the theatre's message types, and so is every message the theatre really sends in a
// session that produces each type. A missing examples folder, a missing example or any mismatch fails.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type ClientMessage, parseClientMessage } from "../src/protocol";
import { TestScreen, type Msg } from "./harness";
import { checkServerMessage, SERVER_TYPES } from "./shapes";

const EXAMPLES = join(__dirname, "..", "..", "protocol", "examples");

/** Every client -> theatre type (a Record, so a new ClientMessage type without an entry here doesn't compile). */
const CLIENT_TYPES: Record<ClientMessage["type"], true> = {
  hello: true,
  ping: true,
  "name.set": true,
  play: true,
  pause: true,
  seek: true,
  load: true,
  "playlist.add": true,
  "playlist.remove": true,
  "playlist.move": true,
  "playlist.play": true,
  skip: true,
  reanchor: true,
  buffering: true,
  rtt: true,
  "roles.create": true,
  "roles.update": true,
  "roles.delete": true,
  "roles.assign": true,
  "viewer.overrides": true,
  "viewer.mute": true,
  "viewer.kick": true,
  "viewer.ban": true,
  "cohosts.set": true,
  "host.transfer": true,
  "screen.close": true,
  leave: true,
  "settings.update": true,
  "code.regenerate": true,
  "chat.send": true,
  "chat.gif": true,
  react: true,
  "subs.unshare": true,
  status: true,
  "item.ended": true,
  "item.duration": true,
  "item.tracks": true,
  "hold.release": true,
  "ready.start": true,
  "ready.answer": true,
};

function examples(dir: "client" | "server"): { file: string; raw: string }[] {
  const path = join(EXAMPLES, dir);
  if (!existsSync(path)) throw new Error(`protocol examples not found at ${path}`);
  return readdirSync(path)
    .filter((f) => f.endsWith(".json"))
    .map((file) => ({ file, raw: readFileSync(join(path, file), "utf8") }));
}

describe("protocol/examples/client through parseClientMessage", () => {
  const files = examples("client");

  it("has one example per client message type, named after it", () => {
    expect(files.map((f) => f.file).sort()).toEqual(
      Object.keys(CLIENT_TYPES)
        .map((t) => `${t}.json`)
        .sort(),
    );
  });

  for (const { file, raw } of files) {
    it(`accepts ${file} and understands every field`, () => {
      const example = JSON.parse(raw) as { type: string; data: Record<string, unknown> };
      expect(Object.keys(example).sort()).toEqual(["data", "type"]);
      const msg = parseClientMessage(raw);
      expect(msg.type).toBe(example.type);
      const parsed = msg.data as Record<string, unknown>;
      // A field the theatre drops would mean the example (or the README) promises something the theatre ignores.
      for (const key of Object.keys(example.data)) expect(parsed[key], `${file}: data.${key}`).not.toBeUndefined();
    });
  }
});

describe("protocol/examples/server against the theatre's message types", () => {
  const files = examples("server");

  it("has one example per theatre message type, named after it", () => {
    expect(files.map((f) => f.file).sort()).toEqual(SERVER_TYPES.map((t) => `${t}.json`).sort());
  });

  for (const { file, raw } of files) {
    it(`matches ${file}`, () => {
      expect(checkServerMessage(JSON.parse(raw), file)).toEqual([]);
    });
  }
});

describe("what the theatre really sends", () => {
  let sent: Msg[] = [];
  let forbidden: Msg | undefined;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
    const t = await TestScreen.create();
    const host = await t.host("Alice");
    const ann = await t.join(await t.device("Ann"));
    const bob = await t.join(await t.device("Bob"));

    await host.send("ping", { t0: 12.5 });
    await host.send("rtt", { value: 38 });
    await host.send("roles.create", { name: "DJ", colour: "#3d8be8", permissions: ["playback.toggle"] });
    await host.send("cohosts.set", { viewers: [ann.id] });
    await host.send("settings.update", { bufferingPolicy: "wait" });
    await host.send("playlist.add", {
      items: [
        { kind: "local", name: "EP 01.mkv", duration: 1420.5 },
        { kind: "url", name: "Trailer", duration: null, url: "https://example.com/trailer.mp4" },
        { kind: "youtube", name: "Clip", duration: 212, url: "https://youtu.be/aqz-KE-bpKQ" },
      ],
    });
    await host.send("item.tracks", {
      id: "i1",
      audio: { default: { index: 2, lang: "jpn", title: "Japanese", codec: "aac", channels: 2 }, allowed: null },
      subtitle: { default: { index: 1, lang: "eng", title: "Full", codec: "subrip", forced: false }, allowed: [{ index: 1 }, "off"] },
    });
    await host.send("settings.update", { youtubeQuality: 720 });
    await host.send("play");
    await ann.send("status", { value: "buffering" }); // "wait for everyone": the screen holds for Ann
    await host.send("hold.release");
    await host.send("react", { emoji: "🎉" });
    await host.send("chat.send", { text: "popcorn ready?" });
    await host.send("chat.gif", { url: "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif", width: 480, height: 270 });
    await host.send("ready.start");
    await ann.send("ready.answer", { id: 1, ready: true });
    const upload = new Request("https://theatre.test/screens/7K3QXM/subs?item=i1&format=srt&name=EP%2001.en.srt", {
      method: "POST",
      headers: { Authorization: `Bearer ${host.token}` },
      body: gzipSync("1\n00:00:01,000 --> 00:00:02,000\nHello\n"),
    });
    expect((await t.obj.fetch(upload)).status).toBe(201);
    await host.send("seek", { to: 60 });
    await host.send("skip", { direction: "next" });
    await bob.send("pause"); // not allowed: error
    forbidden = bob.last("error");
    await host.send("code.regenerate");
    await t.drop(ann);
    await t.advance(60_000);

    sent = [host, ann, bob].flatMap((c) => c.ws.sent);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("sends every theatre message type in this session", () => {
    expect([...new Set(sent.map((m) => m.type))].sort()).toEqual([...SERVER_TYPES].sort());
  });

  it("matches the protocol types in every message", () => {
    expect(sent.flatMap((m, i) => checkServerMessage(m, `message ${i}`))).toEqual([]);
  });

  it("sends the error of the error example for the same action", () => {
    const example = JSON.parse(readFileSync(join(EXAMPLES, "server", "error.json"), "utf8")) as Msg;
    expect(forbidden).toEqual(example);
  });
});
