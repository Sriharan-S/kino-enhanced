// Chat, reactions and GIFs (wiki docs §18). Pure helpers, unit tested.
import { ProtocolError } from "./protocol";

export const CHAT_HISTORY = 100;
export const CHAT_MAX_CHARS = 500;
/** 5 chat messages (text or GIF) per 5 s per viewer. */
export const CHAT_RATE = { count: 5, windowMs: 5_000 } as const;
/** Reactions are cheap and never stored, but still limited. */
export const REACT_RATE = { count: 10, windowMs: 5_000 } as const;

/** The legacy reaction set: always valid, and the quick bar's fallback (§18.3). */
export const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🔥", "👏", "🎉"] as const;
/** A reaction is one emoji (feature `react.emoji`) of at most this many UTF-16 code units. */
export const REACTION_MAX_UNITS = 32;
/** Any single emoji since `react.emoji` (2026-12-12); see isReaction. */
export type Reaction = string;

/**
 * One emoji, never text. A "piece" is an Extended_Pictographic code point with an optional emoji presentation selector
 * (U+FE0F), skin tone (U+1F3FB-1F3FF) or tag sequence (subdivision flags such as England's, ending in U+E007F); pieces
 * may be joined by ZWJ (U+200D) into one sequence (a family, the rainbow flag). Also a flag (two regional indicators) or
 * a keycap (# * 0-9, optional U+FE0F, then U+20E3). Letters, digits alone, whitespace, control characters and two emoji
 * side by side are refused. Emoji added to Unicode later mostly sit in reserved pictographic code points, so they pass.
 */
const PIECE = String.raw`\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier}|[\u{E0020}-\u{E007E}]+\u{E007F})?`;
const EMOJI = new RegExp(String.raw`^(?:${PIECE}(?:‍${PIECE})*|\p{Regional_Indicator}{2}|[#*0-9]️?⃣)$`, "u");

/** GIF URLs are only accepted from these hosts (the client searches the provider; only the URL is sent). */
export const GIF_HOSTS = [/^media[0-9]?\.giphy\.com$/, /^i\.giphy\.com$/, /^media\.tenor\.com$/, /^c\.tenor\.com$/, /^static\.klipy\.com$/];

export interface Gif {
  url: string;
  width: number | null;
  height: number | null;
  title: string | null;
}

export interface ChatMessage {
  id: number;
  at: number;
  kind: "text" | "gif" | "system";
  /** Viewer id and display name at the time; null for system messages. */
  from: string | null;
  name: string | null;
  text: string | null;
  gif: Gif | null;
}

/** Trims, strips control characters (keeps newlines), collapses runs of blank lines; 1–500 characters. */
export function cleanText(v: unknown): string {
  if (typeof v !== "string") throw new ProtocolError("bad_request", "text must be a string");
  const s = v
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (s.length < 1 || s.length > CHAT_MAX_CHARS) throw new ProtocolError("bad_request", `messages must be 1-${CHAT_MAX_CHARS} characters`);
  return s;
}

export function isAllowedGifUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return u.protocol === "https:" && !u.username && !u.password && !u.port && GIF_HOSTS.some((h) => h.test(u.hostname));
}

/** One of the legacy eight, or any single emoji of at most REACTION_MAX_UNITS UTF-16 code units. */
export function isReaction(v: unknown): v is Reaction {
  if (typeof v !== "string" || v.length < 1 || v.length > REACTION_MAX_UNITS) return false;
  return (REACTIONS as readonly string[]).includes(v) || EMOJI.test(v);
}

/** Sliding-window rate limit. Returns the updated timestamps, or null if this one is over the limit. */
export function allow(times: number[] | undefined, now: number, rate: { count: number; windowMs: number }): number[] | null {
  const recent = (times ?? []).filter((t) => now - t < rate.windowMs);
  if (recent.length >= rate.count) return null;
  recent.push(now);
  return recent;
}

/** Appends and keeps the last CHAT_HISTORY messages. */
export function append(history: ChatMessage[], msg: ChatMessage): ChatMessage[] {
  const next = [...history, msg];
  return next.length > CHAT_HISTORY ? next.slice(next.length - CHAT_HISTORY) : next;
}
