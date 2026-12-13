import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nowPlayingTitle, renameNotice, screenInfoFor, type Disclosable } from "../src/disclose";
import { FEATURES, LIMITS, parseClientMessage, ProtocolError } from "../src/protocol";
import * as R from "../src/rbac";
import { allow } from "../src/chat";
import { NAME_RATE } from "../src/ratelimit";

const screen: Disclosable = {
  code: "NEW222",
  name: "Movie night",
  visibility: "public",
  hidden: false,
  maxViewers: 10,
  showDevices: true,
  autoAdvance: true,
  bufferingPolicy: "keep",
  showNowPlaying: false,
  youtubeQuality: 1080,
};
const item = { id: "i1", kind: "local" as const, name: "EP 01.mkv", duration: 1420 };

describe("invite code per viewer (C-6.11)", () => {
  it("only viewers with screen.invite get the current code", () => {
    expect(screenInfoFor(screen, true, "OLD111").code).toBe("NEW222");
    expect(screenInfoFor(screen, false, "OLD111").code).toBe("OLD111");
  });

  it("without it they keep the code they already have (never empty: released clients reconnect with it)", () => {
    const info = screenInfoFor(screen, false, "NEW222");
    expect(info.code).toBe("NEW222");
    expect(info.code.length).toBe(6);
  });

  it("every other field is the same for everyone", () => {
    const { code: _a, ...withCode } = screenInfoFor(screen, true, "OLD111");
    const { code: _b, ...without } = screenInfoFor(screen, false, "OLD111");
    expect(without).toEqual(withCode);
    expect(withCode).toEqual({
      name: "Movie night",
      visibility: "public",
      hidden: false,
      maxViewers: 10,
      showDevices: true,
      autoAdvance: true,
      bufferingPolicy: "keep",
      showNowPlaying: false,
      youtubeQuality: 1080,
    });
  });

  const subject = (over: Partial<R.Subject> = {}, member: Partial<R.Member> = {}): R.Subject => ({
    isOwner: false,
    isActingHost: false,
    isCoHost: false,
    member: { ...R.newMember("x", "web"), ...member },
    ...over,
  });
  const roles = [
    ...R.defaultRoles(),
    { id: "r1", name: "Greeter", colour: null, position: 5, permissions: ["screen.invite" as const], builtin: false },
  ];
  const canInvite = (s: R.Subject, rs = roles) => R.can(s, "screen.invite", rs);

  it("who has screen.invite: host, acting host, co-hosts, roles and overrides granting it; not plain viewers", () => {
    expect(canInvite(subject({ isOwner: true }))).toBe(true);
    expect(canInvite(subject({ isActingHost: true, isCoHost: true }))).toBe(true);
    expect(canInvite(subject({ isCoHost: true }))).toBe(true);
    expect(canInvite(subject({}, { roles: ["r1"] }))).toBe(true);
    expect(canInvite(subject({}, { allow: ["screen.invite"] }))).toBe(true);
    expect(canInvite(subject())).toBe(false);
    expect(canInvite(subject({ isCoHost: true }, { deny: ["screen.invite"] }))).toBe(false);
  });

  it("granting it to the Viewer role gives it to everyone", () => {
    const open = roles.map((r) => (r.id === R.VIEWER_ROLE ? { ...r, permissions: [...r.permissions, "screen.invite" as const] } : r));
    expect(canInvite(subject(), open)).toBe(true);
  });
});

describe("now playing in the lobby (C-4.8)", () => {
  it("is off by default", () => {
    expect(nowPlayingTitle(screen, item)).toBeNull();
  });

  it("shows the current item's title when the host turns it on for a public screen", () => {
    expect(nowPlayingTitle({ ...screen, showNowPlaying: true }, item)).toBe("EP 01.mkv");
    expect(nowPlayingTitle({ ...screen, showNowPlaying: true }, null)).toBeNull();
  });

  it("never for a private screen", () => {
    expect(nowPlayingTitle({ ...screen, showNowPlaying: true, visibility: "private" }, item)).toBeNull();
  });

  it("settings.update takes showNowPlaying as a boolean", () => {
    const m = parseClientMessage(JSON.stringify({ type: "settings.update", data: { showNowPlaying: true } }));
    expect(m).toEqual({ type: "settings.update", data: { showNowPlaying: true } });
    expect(() => parseClientMessage(JSON.stringify({ type: "settings.update", data: { showNowPlaying: "yes" } }))).toThrow(ProtocolError);
  });
});

describe("display name changes (C-3.2)", () => {
  it("name.set is cleaned and limited like hello's name", () => {
    const m = parseClientMessage(JSON.stringify({ type: "name.set", data: { name: "  Bo\u0007b   B " } }));
    expect(m).toEqual({ type: "name.set", data: { name: "Bob B" } });
    for (const name of ["", "   ", "x".repeat(LIMITS.displayName + 1), 42, null]) {
      expect(() => parseClientMessage(JSON.stringify({ type: "name.set", data: { name } }))).toThrow(ProtocolError);
    }
    expect(() => parseClientMessage(JSON.stringify({ type: "name.set", data: { name: "x".repeat(LIMITS.displayName) } }))).not.toThrow();
  });

  it("is announced in chat, except for muted viewers and no-op changes", () => {
    expect(renameNotice("Alice", "Ally", false)).toBe("Alice is now called Ally");
    expect(renameNotice("Alice", "Ally", true)).toBeNull();
    expect(renameNotice("Alice", "Alice", false)).toBeNull();
  });

  it("at most 5 changes a minute", () => {
    let times: number[] | null = [];
    for (let i = 0; i < NAME_RATE.count; i++) times = allow(times!, 1_000 + i, NAME_RATE);
    expect(allow(times!, 2_000, NAME_RATE)).toBeNull();
    expect(allow(times!, 1_000 + NAME_RATE.windowMs, NAME_RATE)).not.toBeNull();
  });
});

describe("feature signal", () => {
  it("lists the additive features; the protocol version stays 1", () => {
    expect([...FEATURES]).toEqual([
      "name.set",
      "lobby.nowPlaying",
      "invite.permission",
      "react.emoji",
      "tracks.control",
      "youtube.quality",
    ]);
    const welcome = JSON.parse(readFileSync(join(__dirname, "..", "..", "protocol", "examples", "server", "welcome.json"), "utf8"));
    expect(welcome.data.features).toEqual([...FEATURES]);
  });
});
