// Runtime shape checks for theatre -> client messages, written against the TypeScript types in src/protocol.ts.
// `obj<T>()` must list every field of T (the compiler checks the keys and, loosely, the value types), and at run time an
// object must have exactly those fields: a missing required field or an extra one is a mismatch.
import type { ChatMessage, Gif } from "../src/chat";
import { REACTIONS } from "../src/chat";
import {
  type Anchor,
  type CoHostInfo,
  type ErrorCode,
  type Item,
  type ReadyCheck,
  type ScreenInfo,
  type ServerMessage,
  type ViewerInfo,
  VIEWER_STATUSES,
  YOUTUBE_QUALITIES,
  type YouTubeQuality,
} from "../src/protocol";
import { PERMISSIONS, type Permission, type Role } from "../src/rbac";
import { SUB_FORMATS, type SubMeta } from "../src/subs";
import type { ItemTracks, TrackChoice, TrackPolicy, TrackRef } from "../src/tracks";

/** Returns the problems found (empty = matches). The phantom `_t` ties a check to the type it checks. */
export interface Check<T> {
  (v: unknown, path: string): string[];
  readonly _t?: T;
}

const check = <T>(ok: (v: unknown) => boolean, what: string): Check<T> =>
  ((v: unknown, path: string) => (ok(v) ? [] : [`${path}: expected ${what}, got ${JSON.stringify(v)}`])) as Check<T>;

export const str = check<string>((v) => typeof v === "string", "a string");
export const num = check<number>((v) => typeof v === "number" && Number.isFinite(v), "a number");
export const bool = check<boolean>((v) => typeof v === "boolean", "a boolean");
export const int = check<number>((v) => Number.isInteger(v), "an integer");

export function oneOf<const L extends string>(values: readonly L[]): Check<L> {
  return check<L>((v) => values.includes(v as L), `one of ${values.join(", ")}`);
}

export function nullable<T>(c: Check<T>): Check<T | null> {
  return ((v: unknown, path: string) => (v === null ? [] : c(v, path))) as Check<T | null>;
}

export function arr<T>(c: Check<T>): Check<T[]> {
  return ((v: unknown, path: string) =>
    Array.isArray(v) ? v.flatMap((x, i) => c(x, `${path}[${i}]`)) : [`${path}: expected an array`]) as Check<T[]>;
}

export function record<T>(c: Check<T>): Check<Record<string, T>> {
  return ((v: unknown, path: string) =>
    typeof v === "object" && v !== null && !Array.isArray(v)
      ? Object.entries(v).flatMap(([k, x]) => c(x, `${path}.${k}`))
      : [`${path}: expected an object`]) as Check<Record<string, T>>;
}

/** Matches when either check does (the second's problems are reported otherwise). */
export function either<A, B>(a: Check<A>, b: Check<B>): Check<A | B> {
  return ((v: unknown, path: string) => (a(v, path).length === 0 ? [] : b(v, path))) as Check<A | B>;
}

/** Marks a field that may be left out. */
export function optional<T>(c: Check<T>): Check<T | undefined> & { optional: true } {
  return Object.assign(((v: unknown, path: string) => (v === undefined ? [] : c(v, path))) as Check<T | undefined>, {
    optional: true as const,
  });
}

type Fields<T> = { [K in keyof T]-?: Check<T[K]> };

export function obj<T>(fields: Fields<T>): Check<T> {
  return ((v: unknown, path: string) => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return [`${path}: expected an object`];
    const o = v as Record<string, unknown>;
    const problems: string[] = [];
    for (const [k, c] of Object.entries(fields) as [string, Check<unknown> & { optional?: true }][]) {
      if (!(k in o)) {
        if (!c.optional) problems.push(`${path}.${k}: missing`);
      } else problems.push(...c(o[k], `${path}.${k}`));
    }
    for (const k of Object.keys(o)) if (!(k in fields)) problems.push(`${path}.${k}: not in the protocol types`);
    return problems;
  }) as Check<T>;
}

// ---- The shared types (protocol README §4.3)

const permission: Check<Permission> = oneOf(PERMISSIONS);

export const anchor = obj<Anchor>({
  itemId: nullable(str),
  state: oneOf(["playing", "paused"]),
  position: num,
  rate: num,
  at: num,
  seq: int,
});

const trackRef = obj<TrackRef>({
  index: int,
  lang: optional(str),
  title: optional(str),
  codec: optional(str),
  channels: optional(int),
  forced: optional(bool),
});
const trackChoice: Check<TrackChoice> = either(oneOf(["off"]), trackRef);
const trackPolicy = obj<TrackPolicy>({ default: nullable(trackChoice), allowed: nullable(arr(trackChoice)), rev: int, by: str });
export const itemTracks = obj<ItemTracks>({ audio: nullable(trackPolicy), subtitle: nullable(trackPolicy) });

export const item = obj<Item>({
  id: str,
  kind: oneOf(["local", "url", "youtube"]),
  name: str,
  duration: nullable(num),
  url: optional(str),
  tracks: optional(itemTracks),
});

const youtubeQuality = check<YouTubeQuality>(
  (v) => YOUTUBE_QUALITIES.includes(v as YouTubeQuality),
  `one of ${YOUTUBE_QUALITIES.join(", ")}`,
);

export const viewer = obj<ViewerInfo>({
  id: str,
  name: str,
  device: nullable(oneOf(["windows", "linux", "android", "web"])),
  isHost: bool,
  rtt: nullable(num),
  buffering: bool,
  roles: arr(str),
  coHost: nullable(int),
  actingHost: bool,
  muted: bool,
  allow: arr(permission),
  deny: arr(permission),
  permissions: arr(permission),
  connected: bool,
  status: oneOf(VIEWER_STATUSES),
});

export const screen = obj<ScreenInfo>({
  code: str,
  name: str,
  visibility: oneOf(["public", "private"]),
  hidden: bool,
  maxViewers: int,
  showDevices: bool,
  autoAdvance: bool,
  bufferingPolicy: oneOf(["keep", "wait"]),
  showNowPlaying: bool,
  youtubeQuality,
});

export const role = obj<Role>({
  id: str,
  name: str,
  colour: nullable(str),
  position: num,
  permissions: arr(permission),
  builtin: bool,
});

export const coHost = obj<CoHostInfo>({ id: str, name: str });

const gif = obj<Gif>({ url: str, width: nullable(int), height: nullable(int), title: nullable(str) });

export const chat = obj<ChatMessage>({
  id: int,
  at: num,
  kind: oneOf(["text", "gif", "system"]),
  from: nullable(str),
  name: nullable(str),
  text: nullable(str),
  gif: nullable(gif),
});

export const sub = obj<SubMeta>({
  id: str,
  itemId: str,
  name: str,
  format: oneOf(SUB_FORMATS),
  size: int,
  from: str,
  fromName: str,
});

export const ready = obj<ReadyCheck>({ id: int, by: str, deadline: num, answers: record(bool), done: bool });

/** Every error code (a Record, so a new ErrorCode without an entry here doesn't compile). */
const ERROR_CODES: Record<ErrorCode, true> = {
  bad_request: true,
  update_required: true,
  not_found: true,
  forbidden: true,
  wrong_password: true,
  full: true,
  banned: true,
  rate_limited: true,
  kicked: true,
  closed: true,
};

type Data<K extends ServerMessage["type"]> = Extract<ServerMessage, { type: K }>["data"];

/** One check per theatre -> client message type. Adding a type to ServerMessage without one here doesn't compile. */
export const SERVER: { [K in ServerMessage["type"]]: Check<Data<K>> } = {
  welcome: obj<Data<"welcome">>({
    self: viewer,
    screen,
    viewers: arr(viewer),
    roles: arr(role),
    coHosts: arr(coHost),
    playlist: arr(item),
    chat: arr(chat),
    subs: arr(sub),
    ready: nullable(ready),
    hold: nullable(arr(str)),
    item: nullable(item),
    anchor,
    serverTime: num,
    features: arr(str),
  }),
  pong: obj<Data<"pong">>({ t0: num, ts: num }),
  anchor,
  item: nullable(item),
  viewers: arr(viewer),
  roles: arr(role),
  cohosts: arr(coHost),
  screen,
  playlist: arr(item),
  chat,
  react: obj<Data<"react">>({ from: str, name: str, emoji: oneOf(REACTIONS) }),
  subs: arr(sub),
  ready: nullable(ready),
  hold: nullable(arr(str)),
  error: obj<Data<"error">>({ code: oneOf(Object.keys(ERROR_CODES) as ErrorCode[]), message: str }),
};

export const SERVER_TYPES = Object.keys(SERVER) as ServerMessage["type"][];

/** Problems with one theatre -> client message (envelope and data). */
export function checkServerMessage(m: unknown, where: string): string[] {
  if (typeof m !== "object" || m === null) return [`${where}: not an object`];
  const { type, data, ...rest } = m as { type?: unknown; data?: unknown };
  const problems = Object.keys(rest).map((k) => `${where}.${k}: not in the envelope`);
  if (typeof type !== "string" || !(type in SERVER)) return [...problems, `${where}: unknown type ${String(type)}`];
  return [...problems, ...SERVER[type as ServerMessage["type"]](data, `${where}(${type}).data`)];
}
