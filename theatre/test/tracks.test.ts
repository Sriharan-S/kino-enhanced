// Tracks for everyone (docs §13.8, feature tracks.control) and the YouTube quality setting (docs §15.6, feature
// youtube.quality): validation, revisions, permission, broadcasts, limits and screens stored before them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseClientMessage, ProtocolError, type Item, type ScreenInfo } from "../src/protocol";
import * as R from "../src/rbac";
import { TRACKS_RATE } from "../src/ratelimit";
import { applyTracks, type ItemTracks, TRACK_LIMITS, tracksLogFields, tracksNotice, type TracksUpdate } from "../src/tracks";
import { type Client, TestScreen } from "./harness";

const parse = (data: object) => parseClientMessage(JSON.stringify({ type: "item.tracks", data }));
const refused = (data: object): string => {
  try {
    parse(data);
  } catch (e) {
    expect(e).toBeInstanceOf(ProtocolError);
    expect((e as ProtocolError).code).toBe("bad_request");
    return (e as Error).message;
  }
  throw new Error("accepted");
};

const jpn = { index: 2, lang: "jpn", title: "Japanese", codec: "aac", channels: 2 };
const eng = { index: 1, lang: "eng", title: "Full", codec: "subrip", forced: false };

describe("item.tracks validation", () => {
  it("accepts a default and a lock, Off for subtitles, and keeps only known fields", () => {
    const msg = parse({
      id: "i1",
      audio: { default: { ...jpn, extra: "ignored", external: false }, allowed: null },
      subtitle: { default: "off", allowed: [eng, "off"] },
    });
    expect(msg).toEqual({
      type: "item.tracks",
      data: { id: "i1", audio: { default: jpn, allowed: null }, subtitle: { default: "off", allowed: [eng, "off"] } },
    });
  });

  it("cleans titles and trims languages and codecs; blank or null fields are left out", () => {
    const msg = parse({
      id: "i1",
      audio: { default: { index: 1, lang: " en-US ", title: "  Director's\u0007   commentary ", codec: " eac3 ", channels: null } },
    });
    expect(msg.data).toEqual({
      id: "i1",
      audio: { default: { index: 1, lang: "en-US", title: "Director's commentary", codec: "eac3" }, allowed: null },
    });
    const blank = parse({ id: "i1", subtitle: { default: { index: 3, lang: "", title: "   ", codec: null, forced: null } } });
    expect(blank.data).toEqual({ id: "i1", subtitle: { default: { index: 3 }, allowed: null } });
  });

  it("null clears a part; a part with neither a default nor a lock is a clear too; an absent part is unchanged", () => {
    expect(parse({ id: "i1", audio: null }).data).toEqual({ id: "i1", audio: null });
    expect(parse({ id: "i1", subtitle: {} }).data).toEqual({ id: "i1", subtitle: null });
    expect(parse({ id: "i1", subtitle: { default: null, allowed: null } }).data).toEqual({ id: "i1", subtitle: null });
    expect("subtitle" in parse({ id: "i1", audio: null }).data).toBe(false);
  });

  it("refuses with plain words", () => {
    expect(refused({ id: "x", audio: null })).toBe("id must be an item id");
    expect(refused({ id: "i1" })).toBe("send audio, subtitle or both");
    expect(refused({ id: "i1", audio: "jpn" })).toBe("audio must be an object or null");
    expect(refused({ id: "i1", audio: { default: "off" } })).toBe("audio.default must be a track");
    expect(refused({ id: "i1", subtitle: { default: 3 } })).toBe('subtitle.default must be a track or "off"');
    expect(refused({ id: "i1", audio: { default: { index: 0 } } })).toBe("audio.default.index must be a whole number from 1 to 999");
    expect(refused({ id: "i1", audio: { default: { index: 1.5 } } })).toBe("audio.default.index must be a whole number from 1 to 999");
    expect(refused({ id: "i1", audio: { default: { index: 1000 } } })).toBe("audio.default.index must be a whole number from 1 to 999");
    expect(refused({ id: "i1", audio: { default: { index: 1, lang: "english language" } } })).toMatch(
      /^audio\.default\.lang must be a language tag/,
    );
    expect(refused({ id: "i1", audio: { default: { index: 1, lang: "en-" + "x".repeat(14) } } })).toMatch(/at most 16 characters/);
    expect(refused({ id: "i1", audio: { default: { index: 1, title: "t".repeat(101) } } })).toBe(
      "audio.default.title must be 1-100 characters",
    );
    expect(refused({ id: "i1", audio: { default: { index: 1, codec: "a a" } } })).toMatch(/^audio\.default\.codec must be a codec name/);
    expect(refused({ id: "i1", audio: { default: { index: 1, codec: "c".repeat(33) } } })).toMatch(/codec/);
    expect(refused({ id: "i1", audio: { default: { index: 1, channels: 0 } } })).toBe(
      "audio.default.channels must be a whole number from 1 to 64",
    );
    expect(refused({ id: "i1", subtitle: { default: { index: 1, channels: 2 } } })).toBe(
      "subtitle.default.channels is only for audio tracks",
    );
    expect(refused({ id: "i1", audio: { default: { index: 1, forced: true } } })).toBe("audio.default.forced is only for subtitle tracks");
    expect(refused({ id: "i1", subtitle: { default: { index: 1, forced: "yes" } } })).toBe("subtitle.default.forced must be boolean");
    expect(refused({ id: "i1", subtitle: { default: { index: 1, external: true } } })).toBe(
      "subtitle.default: only tracks that come with the video can be chosen for everyone",
    );
    expect(refused({ id: "i1", audio: { allowed: [] } })).toBe("audio.allowed must be a list of 1-32 tracks, or null");
    expect(refused({ id: "i1", audio: { allowed: "all" } })).toBe("audio.allowed must be a list of 1-32 tracks, or null");
    const many = Array.from({ length: TRACK_LIMITS.maxAllowed + 1 }, (_, i) => ({ index: i + 1 }));
    expect(refused({ id: "i1", audio: { allowed: many } })).toBe("audio.allowed must be a list of 1-32 tracks, or null");
    expect(refused({ id: "i1", audio: { allowed: [{ index: 1 }, { index: 1, lang: "en" }] } })).toBe(
      "audio.allowed lists the same track twice",
    );
    expect(refused({ id: "i1", subtitle: { allowed: ["off", "off"] } })).toBe("subtitle.allowed lists the same track twice");
    expect(refused({ id: "i1", subtitle: { allowed: [{ index: 1 }, { index: 2, lang: 5 }] } })).toMatch(/^subtitle\.allowed\[1\]\.lang/);
    expect(refused({ id: "i1", audio: { default: { index: 3 }, allowed: [{ index: 1 }, { index: 2 }] } })).toBe(
      "audio.default must be one of the allowed tracks",
    );
    expect(refused({ id: "i1", subtitle: { default: "off", allowed: [{ index: 1 }] } })).toBe(
      "subtitle.default must be one of the allowed tracks",
    );
  });

  it("32 allowed tracks with long titles still fit one message", () => {
    const allowed = Array.from({ length: 32 }, (_, i) => ({
      index: i + 1,
      lang: "en-GB",
      title: "t".repeat(100),
      codec: "hdmv_pgs_subtitle",
      forced: false,
    }));
    const raw = JSON.stringify({ type: "item.tracks", data: { id: "i1", subtitle: { default: allowed[0], allowed } } });
    expect(raw.length).toBeLessThan(16 * 1024);
    expect(parse(JSON.parse(raw).data).data).toMatchObject({ subtitle: { allowed: { length: 32 } } });
  });
});

describe("applyTracks, notices and logs", () => {
  const upd = (u: Omit<TracksUpdate, "id">): TracksUpdate => ({ id: "i1", ...u });
  let rev = 0;
  const next = () => ++rev;

  it("gives each part sent a new rev, also for a re-send, and leaves the others alone", () => {
    rev = 0;
    const a = applyTracks(undefined, upd({ audio: { default: jpn, allowed: null } }), next, "Alice");
    expect(a).toEqual({ tracks: { audio: { default: jpn, allowed: null, rev: 1, by: "Alice" }, subtitle: null }, changed: ["audio"] });
    const b = applyTracks(a.tracks, upd({ subtitle: { default: "off", allowed: null } }), next, "Bob");
    expect(b.tracks).toEqual({ audio: a.tracks!.audio, subtitle: { default: "off", allowed: null, rev: 2, by: "Bob" } });
    const c = applyTracks(b.tracks, upd({ audio: { default: jpn, allowed: null } }), next, "Alice");
    expect(c.tracks!.audio!.rev).toBe(3);
    expect(c.changed).toEqual(["audio"]);
  });

  it("clearing an absent part changes nothing; clearing the last part removes tracks", () => {
    rev = 10;
    expect(applyTracks(undefined, upd({ audio: null, subtitle: null }), next, "A")).toEqual({ tracks: undefined, changed: [] });
    const set: ItemTracks = { audio: { default: jpn, allowed: null, rev: 4, by: "A" }, subtitle: null };
    expect(applyTracks(set, upd({ audio: null, subtitle: null }), next, "A")).toEqual({ tracks: undefined, changed: ["audio"] });
    expect(rev).toBe(10);
  });

  it("says in chat what changed", () => {
    expect(tracksNotice("Alice", "EP 01.mkv", ["audio"])).toBe("Alice changed the audio track for EP 01.mkv");
    expect(tracksNotice("Alice", "EP 01.mkv", ["subtitle"])).toBe("Alice changed the subtitles for EP 01.mkv");
    expect(tracksNotice("Alice", "EP 01.mkv", ["audio", "subtitle"])).toBe("Alice changed the audio track and subtitles for EP 01.mkv");
  });

  it("logs what happened, never names, titles or languages", () => {
    const fields = tracksLogFields(upd({ audio: { default: jpn, allowed: [jpn] }, subtitle: null }));
    expect(fields).toEqual({ audio: "default+lock", audioAllowed: 1, subtitle: "cleared" });
    expect(JSON.stringify(fields)).not.toMatch(/jpn|Japanese|aac/);
  });
});

describe("tracks.control permission", () => {
  it("is the co-hosts' and not the viewers' by default", () => {
    const [coHost, viewer] = R.defaultRoles();
    expect(coHost!.permissions).toContain("tracks.control");
    expect(viewer!.permissions).not.toContain("tracks.control");
    expect(R.PERMISSIONS.indexOf("tracks.control")).toBe(R.PERMISSIONS.indexOf("subtitles.share") + 1);
  });
});

describe("item.tracks in a screen", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const items = (c: Client): Item[] => c.last("playlist")!.data as Item[];
  const errorOf = (c: Client) => c.last("error")?.data as { code: string; message: string } | undefined;

  async function setup() {
    const t = await TestScreen.create();
    const host = await t.host("Alice");
    const bob = await t.join(await t.device("Bob"));
    await host.send("playlist.add", {
      items: [
        { kind: "local", name: "EP 01.mkv", duration: 1420 },
        { kind: "youtube", name: "Clip", duration: 212, url: "https://youtu.be/aqz-KE-bpKQ" },
      ],
    });
    return { t, host, bob };
  }

  it("sets, broadcasts in playlist and item, raises rev, and tells everyone in chat", async () => {
    const { host, bob } = await setup();
    await host.send("item.tracks", { id: "i1", audio: { default: jpn } });
    const tracks = items(bob)[0]!.tracks!;
    expect(tracks).toEqual({ audio: { default: jpn, allowed: null, rev: 1, by: "Alice" }, subtitle: null });
    expect((bob.last("item")!.data as Item).tracks).toEqual(tracks); // i1 is current
    expect(bob.last("chat")!.data).toMatchObject({ kind: "system", text: "Alice changed the audio track for EP 01.mkv" });

    // A re-send puts everyone back on the default: a new rev.
    await host.send("item.tracks", { id: "i1", audio: { default: jpn } });
    expect(items(bob)[0]!.tracks!.audio!.rev).toBe(2);

    // Not the current item: playlist only.
    const itemsBefore = bob.got("item").length;
    await host.send("item.tracks", { id: "i2", subtitle: { default: "off", allowed: ["off", { index: 1, lang: "en" }] } });
    expect(items(bob)[1]!.tracks!.subtitle).toEqual({ default: "off", allowed: ["off", { index: 1, lang: "en" }], rev: 3, by: "Alice" });
    expect(bob.got("item").length).toBe(itemsBefore);
    expect(bob.last("chat")!.data).toMatchObject({ text: "Alice changed the subtitles for Clip" });
  });

  it("clears a part, then the whole thing; a clear of nothing sends nothing; rev never repeats", async () => {
    const { host, bob } = await setup();
    await host.send("item.tracks", { id: "i1", audio: { default: jpn }, subtitle: { default: eng } });
    expect(bob.last("chat")!.data).toMatchObject({ text: "Alice changed the audio track and subtitles for EP 01.mkv" });
    await host.send("item.tracks", { id: "i1", audio: null });
    expect(items(bob)[0]!.tracks).toEqual({ audio: null, subtitle: { default: eng, allowed: null, rev: 2, by: "Alice" } });
    await host.send("item.tracks", { id: "i1", subtitle: null });
    expect("tracks" in items(bob)[0]!).toBe(false);
    expect("tracks" in (bob.last("item")!.data as Item)).toBe(false);
    const sent = bob.ws.sent.length;
    await host.send("item.tracks", { id: "i1", audio: null, subtitle: null });
    expect(bob.ws.sent.length).toBe(sent);
    await host.send("item.tracks", { id: "i1", audio: { default: jpn } });
    expect(items(bob)[0]!.tracks!.audio!.rev).toBe(3);
  });

  it("needs tracks.control, which roles and overrides can grant or deny", async () => {
    const { host, bob } = await setup();
    await bob.send("item.tracks", { id: "i1", audio: { default: jpn } });
    expect(errorOf(bob)).toEqual({ code: "forbidden", message: "you don't have permission: tracks.control" });
    expect("tracks" in items(host)[0]!).toBe(false);

    await host.send("viewer.overrides", { viewer: bob.id, allow: ["tracks.control"], deny: [] });
    await bob.send("item.tracks", { id: "i1", audio: { default: jpn } });
    expect(items(host)[0]!.tracks!.audio!.by).toBe("Bob");

    await host.send("cohosts.set", { viewers: [bob.id] });
    await host.send("viewer.overrides", { viewer: bob.id, allow: [], deny: ["tracks.control"] });
    await bob.send("item.tracks", { id: "i1", audio: null });
    expect(errorOf(bob)?.code).toBe("forbidden");
  });

  it("refuses an unknown item, and limits changes to 10 a minute", async () => {
    const { t, host } = await setup();
    await host.send("item.tracks", { id: "i9", audio: { default: jpn } });
    expect(errorOf(host)).toEqual({ code: "not_found", message: "no such item" });
    for (let i = 1; i < TRACKS_RATE.count; i++) await host.send("item.tracks", { id: "i1", audio: { default: jpn } });
    expect(errorOf(host)?.code).toBe("not_found");
    await host.send("item.tracks", { id: "i1", audio: { default: jpn } });
    expect(errorOf(host)).toEqual({ code: "rate_limited", message: "slow down a little" });
    await t.advance(TRACKS_RATE.windowMs);
    const before = host.got("error").length;
    await host.send("item.tracks", { id: "i1", audio: { default: jpn } });
    expect(host.got("error").length).toBe(before);
  });

  it("keeps the screen's track choices within budget", async () => {
    const { host } = await setup();
    const big = { index: 1, lang: "en-GB", title: "t".repeat(100), codec: "hdmv_pgs_subtitle", forced: false };
    const allowed = Array.from({ length: 32 }, (_, i) => ({ ...big, index: i + 1 }));
    await host.send("playlist.add", { items: Array.from({ length: 60 }, (_, i) => ({ kind: "local", name: `F${i}.mkv`, duration: 10 })) });
    const ids = items(host).map((i) => i.id);
    let refusedAt = -1;
    for (const [n, id] of ids.entries()) {
      vi.setSystemTime(Date.now() + TRACKS_RATE.windowMs); // past the rate limit
      await host.send("item.tracks", { id, subtitle: { default: big, allowed } });
      if (host.last("error")?.data && (host.last("error")!.data as { message: string }).message.includes("too many track choices")) {
        refusedAt = n;
        break;
      }
    }
    expect(refusedAt).toBeGreaterThan(30);
    const total = items(host).reduce((sum, i) => sum + (i.tracks ? JSON.stringify(i.tracks).length : 0), 0);
    expect(total).toBeLessThanOrEqual(TRACK_LIMITS.screenBudget);
    // Clearing still works.
    await host.send("item.tracks", { id: ids[0]!, subtitle: null });
    expect("tracks" in items(host)[0]!).toBe(false);
  });

  it("joiners get the choices with the playlist and the current item; removing the item removes them", async () => {
    const { t, host } = await setup();
    await host.send("item.tracks", { id: "i1", subtitle: { allowed: [eng, "off"] } });
    const carol = await t.join(await t.device("Carol"));
    const w = carol.last("welcome")!.data as { playlist: Item[]; item: Item };
    expect(w.playlist[0]!.tracks!.subtitle!.allowed).toEqual([eng, "off"]);
    expect(w.item.tracks).toEqual(w.playlist[0]!.tracks);
    await host.send("playlist.remove", { id: "i1" });
    expect(items(carol).some((i) => i.id === "i1")).toBe(false);
  });

  it("survives the object being evicted, and keeps counting revisions from where it was", async () => {
    const { t, host, bob } = await setup();
    await host.send("item.tracks", { id: "i1", audio: { default: jpn } });
    await t.reload();
    await host.send("item.tracks", { id: "i2", audio: { default: jpn } });
    expect(items(bob)[0]!.tracks!.audio!.rev).toBe(1);
    expect(items(bob)[1]!.tracks!.audio!.rev).toBe(2);
  });
});

describe("youtubeQuality screen setting", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("validates the value", () => {
    const parseSettings = (data: object) => parseClientMessage(JSON.stringify({ type: "settings.update", data }));
    for (const q of [144, 240, 360, 480, 720, 1080, 1440, 2160, 4320, "auto"])
      expect(parseSettings({ youtubeQuality: q }).data).toEqual({ youtubeQuality: q });
    for (const q of [1000, "1080", "Auto", null, 0, 1080.5])
      expect(() => parseSettings({ youtubeQuality: q })).toThrow(
        "youtubeQuality must be auto or one of 144, 240, 360, 480, 720, 1080, 1440, 2160, 4320",
      );
  });

  it("is 1080 by default, set with screen.settings and sent to everyone", async () => {
    const t = await TestScreen.create();
    const host = await t.host("Alice");
    const bob = await t.join(await t.device("Bob"));
    expect((bob.last("welcome")!.data as { screen: ScreenInfo }).screen.youtubeQuality).toBe(1080);
    await bob.send("settings.update", { youtubeQuality: 480 });
    expect(bob.last("error")!.data).toEqual({ code: "forbidden", message: "you don't have permission: screen.settings" });
    await host.send("settings.update", { youtubeQuality: "auto" });
    expect((bob.last("screen")!.data as ScreenInfo).youtubeQuality).toBe("auto");
    await host.send("settings.update", { youtubeQuality: 2160 });
    expect((bob.last("screen")!.data as ScreenInfo).youtubeQuality).toBe(2160);
  });
});

describe("a screen stored before these features", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("gets the default quality and a revision counter, and its co-hosts get tracks.control", async () => {
    const t = await TestScreen.create();
    const host = await t.host("Alice");
    const ann = await t.join(await t.device("Ann"));
    await host.send("cohosts.set", { viewers: [ann.id] });
    await host.send("playlist.add", { items: [{ kind: "local", name: "EP 01.mkv", duration: 1420 }] });

    // As an older deploy stored it.
    const state = t.ctx.storage.data.get("state") as Record<string, unknown> & { roles: R.Role[] };
    delete state.youtubeQuality;
    delete state.trackSeq;
    for (const r of state.roles) r.permissions = r.permissions.filter((p) => p !== "tracks.control");
    await t.reload();

    await ann.send("item.tracks", { id: "i1", audio: { default: jpn } });
    expect(ann.last("error")).toBeUndefined();
    expect(items(host)[0]!.tracks!.audio).toEqual({ default: jpn, allowed: null, rev: 1, by: "Ann" });
    await host.send("settings.update", {});
    expect((ann.last("screen")!.data as ScreenInfo).youtubeQuality).toBe(1080);
    const roles = (t.ctx.storage.data.get("state") as { roles: R.Role[] }).roles;
    expect(roles.find((r) => r.id === R.COHOST_ROLE)!.permissions).toEqual([...R.PERMISSIONS]);
    expect(roles.find((r) => r.id === R.VIEWER_ROLE)!.permissions).not.toContain("tracks.control");
  });

  const items = (c: Client): Item[] => c.last("playlist")!.data as Item[];
});
