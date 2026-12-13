// Tracks for everyone (wiki docs §13.8, feature `tracks.control`): per playlist item, a default audio and subtitle track
// and an optional lock, set with `item.tracks`. Pure functions, unit tested; the Screen DO applies them.
import { cleanName, ProtocolError } from "./protocol";

/** A track as the setter's player sees it. Clients match it against their own copy (docs §13.8, "Matching"). */
export interface TrackRef {
  /** 1-based position among the tracks of its kind that come with the video, in the setter's copy. */
  index: number;
  lang?: string;
  title?: string;
  codec?: string;
  /** Audio only. */
  channels?: number;
  /** Subtitles only. */
  forced?: boolean;
}

/** "off" is only valid for subtitles. */
export type TrackChoice = TrackRef | "off";

/** One part (audio or subtitles) as stored and sent. */
export interface TrackPolicy {
  default: TrackChoice | null;
  allowed: TrackChoice[] | null;
  /** From one counter per screen: only grows, so clients can tell a new setting from a re-send of the playlist. */
  rev: number;
  /** The setter's display name at the time. */
  by: string;
}

export interface ItemTracks {
  audio: TrackPolicy | null;
  subtitle: TrackPolicy | null;
}

export type TrackKind = "audio" | "subtitle";
export const TRACK_KINDS: readonly TrackKind[] = ["audio", "subtitle"];

/** A part as sent by a client: null clears it. */
export type PolicyInput = { default: TrackChoice | null; allowed: TrackChoice[] | null } | null;

/** `item.tracks` data after validation. An absent kind is left unchanged. */
export interface TracksUpdate {
  id: string;
  audio?: PolicyInput;
  subtitle?: PolicyInput;
}

export const TRACK_LIMITS = {
  maxIndex: 999,
  maxAllowed: 32,
  lang: 16,
  title: 100,
  codec: 32,
  maxChannels: 64,
  /** All items' stored `tracks` together, as JSON characters: keeps `welcome` and `playlist` well under 1 MiB. */
  screenBudget: 200_000,
} as const;

const LANG = /^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/;
const CODEC = /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,31}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bad = (message: string): never => {
  throw new ProtocolError("bad_request", message);
};
/** Absent: undefined, null, or a blank string (clients may send "" for "unknown"). */
const absent = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

function wholeNumber(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) bad(`${path} must be a whole number from ${min} to ${max}`);
  return v as number;
}

function trackRef(v: unknown, path: string, kind: TrackKind): TrackChoice {
  if (v === "off" && kind === "subtitle") return "off";
  if (!isObj(v)) return bad(kind === "subtitle" ? `${path} must be a track or "off"` : `${path} must be a track`);
  const ref: TrackRef = { index: wholeNumber(v.index, `${path}.index`, 1, TRACK_LIMITS.maxIndex) };
  if (!absent(v.lang)) {
    const lang = typeof v.lang === "string" ? v.lang.trim() : "";
    if (lang.length > TRACK_LIMITS.lang || !LANG.test(lang))
      bad(`${path}.lang must be a language tag such as en, jpn or pt-BR (at most ${TRACK_LIMITS.lang} characters)`);
    ref.lang = lang;
  }
  if (!absent(v.title)) ref.title = cleanName(v.title, `${path}.title`, TRACK_LIMITS.title);
  if (!absent(v.codec)) {
    const codec = typeof v.codec === "string" ? v.codec.trim() : "";
    if (!CODEC.test(codec)) bad(`${path}.codec must be a codec name (at most ${TRACK_LIMITS.codec} letters, digits and . _ + -)`);
    ref.codec = codec;
  }
  if (v.channels !== undefined && v.channels !== null) {
    if (kind !== "audio") bad(`${path}.channels is only for audio tracks`);
    ref.channels = wholeNumber(v.channels, `${path}.channels`, 1, TRACK_LIMITS.maxChannels);
  }
  if (v.forced !== undefined && v.forced !== null) {
    if (kind !== "subtitle") bad(`${path}.forced is only for subtitle tracks`);
    if (typeof v.forced !== "boolean") bad(`${path}.forced must be boolean`);
    ref.forced = v.forced as boolean;
  }
  if (v.external !== undefined && v.external !== null && v.external !== false) {
    if (v.external === true) bad(`${path}: only tracks that come with the video can be chosen for everyone`);
    bad(`${path}.external must be boolean`);
  }
  return ref;
}

const keyOf = (c: TrackChoice): string => (c === "off" ? "off" : `#${c.index}`);

function policy(v: unknown, kind: TrackKind): PolicyInput {
  if (v === null) return null;
  if (!isObj(v)) return bad(`${kind} must be an object or null`);
  const def = v.default === undefined || v.default === null ? null : trackRef(v.default, `${kind}.default`, kind);
  let allowed: TrackChoice[] | null = null;
  if (v.allowed !== undefined && v.allowed !== null) {
    if (!Array.isArray(v.allowed) || v.allowed.length < 1 || v.allowed.length > TRACK_LIMITS.maxAllowed)
      bad(`${kind}.allowed must be a list of 1-${TRACK_LIMITS.maxAllowed} tracks, or null`);
    allowed = (v.allowed as unknown[]).map((a, i) => trackRef(a, `${kind}.allowed[${i}]`, kind));
    const keys = allowed.map(keyOf);
    if (new Set(keys).size !== keys.length) bad(`${kind}.allowed lists the same track twice`);
    if (def !== null && !keys.includes(keyOf(def))) bad(`${kind}.default must be one of the allowed tracks`);
  }
  // Neither a default nor a lock: nothing to keep, so it is a clear.
  return def === null && allowed === null ? null : { default: def, allowed };
}

/** Validates `item.tracks` data (everything but the item id, which the caller checks). */
export function parseTracksUpdate(d: Record<string, unknown>, id: string): TracksUpdate {
  if (d.audio === undefined && d.subtitle === undefined) bad("send audio, subtitle or both");
  const out: TracksUpdate = { id };
  if (d.audio !== undefined) out.audio = policy(d.audio, "audio");
  if (d.subtitle !== undefined) out.subtitle = policy(d.subtitle, "subtitle");
  return out;
}

/**
 * The item's new `tracks` after an update (undefined when no part is left) and the kinds that changed. A part sent as an
 * object always changes (a new rev, even for the same choice: that is how a host puts everyone back on the default);
 * a part sent as null changes only if one was set.
 */
export function applyTracks(
  current: ItemTracks | undefined,
  update: TracksUpdate,
  nextRev: () => number,
  by: string,
): { tracks: ItemTracks | undefined; changed: TrackKind[] } {
  const next: ItemTracks = { audio: current?.audio ?? null, subtitle: current?.subtitle ?? null };
  const changed: TrackKind[] = [];
  for (const kind of TRACK_KINDS) {
    const input = update[kind];
    if (input === undefined) continue;
    if (input === null) {
      if (next[kind] === null) continue;
      next[kind] = null;
    } else {
      next[kind] = { default: input.default, allowed: input.allowed, rev: nextRev(), by };
    }
    changed.push(kind);
  }
  return { tracks: next.audio === null && next.subtitle === null ? undefined : next, changed };
}

/** Size of a `tracks` value as stored and sent (JSON characters). */
export const tracksSize = (t: ItemTracks | undefined): number => (t ? JSON.stringify(t).length : 0);

/** The chat line for a change; `changed` is never empty. */
export function tracksNotice(name: string, itemName: string, changed: TrackKind[]): string {
  const what = changed.length === 2 ? "the audio track and subtitles" : changed[0] === "audio" ? "the audio track" : "the subtitles";
  return `${name} changed ${what} for ${itemName}`;
}

/** For logs: what happened to each part, without names, titles or languages. */
export function tracksLogFields(update: TracksUpdate): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const kind of TRACK_KINDS) {
    const input = update[kind];
    if (input === undefined) continue;
    out[kind] = input === null ? "cleared" : input.default === null ? "lock" : input.allowed === null ? "default" : "default+lock";
    if (input?.allowed) out[`${kind}Allowed`] = input.allowed.length;
  }
  return out;
}
