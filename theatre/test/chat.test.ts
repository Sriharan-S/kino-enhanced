import { describe, expect, it } from "vitest";
import * as C from "../src/chat";
import { parseClientMessage, ProtocolError } from "../src/protocol";

describe("chat text", () => {
  it("trims, keeps newlines, strips control characters, collapses blank lines", () => {
    expect(C.cleanText("  hi\u0007 there \r\n\r\n\r\n\r\nbye  ")).toBe("hi there \n\nbye");
  });

  it("rejects empty and over-long messages", () => {
    expect(() => C.cleanText("   ")).toThrow(ProtocolError);
    expect(() => C.cleanText("x".repeat(501))).toThrow(ProtocolError);
    expect(C.cleanText("x".repeat(500))).toHaveLength(500);
  });
});

describe("GIF URLs", () => {
  it("accepts https URLs from GIF services only", () => {
    expect(C.isAllowedGifUrl("https://media.giphy.com/media/abc/giphy.gif")).toBe(true);
    expect(C.isAllowedGifUrl("https://media3.giphy.com/media/abc/200.gif")).toBe(true);
    expect(C.isAllowedGifUrl("https://media.tenor.com/xyz/tenor.gif")).toBe(true);
    expect(C.isAllowedGifUrl("http://media.giphy.com/media/abc/giphy.gif")).toBe(false); // not https
    expect(C.isAllowedGifUrl("https://media.giphy.com.evil.example/x.gif")).toBe(false);
    expect(C.isAllowedGifUrl("https://user:pw@media.giphy.com/x.gif")).toBe(false);
    expect(C.isAllowedGifUrl("https://media.giphy.com:8443/x.gif")).toBe(false);
    expect(C.isAllowedGifUrl("not a url")).toBe(false);
  });
});

describe("rate limit and history", () => {
  it("allows 5 per 5 s, sliding", () => {
    let times: number[] | undefined;
    for (let i = 0; i < 5; i++) {
      times = C.allow(times, 1000 + i * 100, C.CHAT_RATE) ?? undefined;
      expect(times).toBeDefined();
    }
    expect(C.allow(times, 1500, C.CHAT_RATE)).toBeNull();
    expect(C.allow(times, 6001, C.CHAT_RATE)).not.toBeNull(); // the first one has aged out
  });

  it("keeps the last 100 messages", () => {
    let h: C.ChatMessage[] = [];
    for (let i = 1; i <= 105; i++) h = C.append(h, { id: i, at: i, kind: "text", from: "a", name: "A", text: `${i}`, gif: null });
    expect(h).toHaveLength(100);
    expect(h[0]!.id).toBe(6);
    expect(h.at(-1)!.id).toBe(105);
  });

  it("accepts the legacy eight and any single emoji (react.emoji)", () => {
    for (const e of C.REACTIONS) expect(C.isReaction(e), e).toBe(true);
    const valid = [
      "👍",
      "❤️",
      "❤", // text-default heart without U+FE0F
      "🦄",
      "💩",
      "👍🏽", // skin tone
      "👨‍👩‍👧", // ZWJ family
      "🏳️‍🌈", // ZWJ with a presentation selector
      "🧑🏽‍🤝‍🧑🏿", // ZWJ with skin tones
      "❤️‍🔥",
      "🇮🇳", // flag
      "🏴󠁧󠁢󠁥󠁮󠁧󠁿", // tag sequence (England)
      "1️⃣", // keycap
      "#⃣", // keycap without U+FE0F
      "©️",
    ];
    for (const e of valid) expect(C.isReaction(e), e).toBe(true);
  });

  it("refuses text, digits, whitespace, several emoji and long strings", () => {
    const invalid: unknown[] = [
      "",
      "a",
      "1",
      "#",
      " ",
      "\n",
      " 👍",
      "👍 ",
      "👍👍",
      "🇮🇳🇮🇳",
      "🇮", // one regional indicator
      "hi 👍",
      "👍a",
      "\u0007",
      "👍\u0000",
      "\u200D",
      "👍\u200D", // dangling joiner
      "\u200D👍",
      "\uFE0F",
      "🏽", // skin tone alone
      "\uD83D", // lone surrogate
      "👍".repeat(17),
      Array(12).fill("👨").join("\u200D"), // a joined chain of 35 code units
      null,
      undefined,
      1,
      ["👍"],
    ];
    for (const e of invalid) expect(C.isReaction(e), JSON.stringify(e)).toBe(false);
    expect(C.REACTION_MAX_UNITS).toBe(32);
  });

  it("the react message takes any single emoji and refuses the rest with a plain message", () => {
    expect(parseClientMessage(JSON.stringify({ type: "react", data: { emoji: "🦄" } }))).toEqual({ type: "react", data: { emoji: "🦄" } });
    expect(() => parseClientMessage(JSON.stringify({ type: "react", data: { emoji: "lol" } }))).toThrow("a reaction must be one emoji");
  });
});
