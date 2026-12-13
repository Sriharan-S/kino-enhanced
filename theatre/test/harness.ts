// Drives a real ScreenDO in Node through fakes of what the Workers runtime gives it: storage (with the alarm), hibernatable
// WebSockets with attachments and tags, and the Lobby object it reports to. The clock is vitest's fake Date, so the
// lifecycle timers (5 and 15 minutes, the 60 s grace) run in an instant. Counts every storage and Lobby call, for the
// free-tier budget (budget.test.ts).
import { vi } from "vitest";
import { sha256Hex } from "../src/crypto";
import type { Listing } from "../src/lobby";
import { ScreenDO, type ScreenInit } from "../src/screen";

export interface Msg {
  type: string;
  data: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** A hibernatable WebSocket as the Screen DO sees it. */
export class FakeSocket {
  readonly sent: Msg[] = [];
  closed: { code: number; reason: string } | null = null;
  private attachment: string | null = null;

  constructor(readonly tags: string[]) {}

  send(text: string): void {
    if (this.closed) throw new Error("socket closed");
    this.sent.push(JSON.parse(text) as Msg);
  }
  close(code: number, reason: string): void {
    this.closed ??= { code, reason };
  }
  serializeAttachment(v: unknown): void {
    this.attachment = v === null || v === undefined ? null : JSON.stringify(v);
  }
  deserializeAttachment(): unknown {
    return this.attachment === null ? null : JSON.parse(this.attachment);
  }
}

/** Every call counts: rows read and written are what the free plan meters for SQLite-backed objects. */
export interface Ops {
  get: number;
  put: number;
  delete: number;
  deleteAll: number;
  setAlarm: number;
  deleteAlarm: number;
}

class FakeStorage {
  readonly data = new Map<string, unknown>();
  alarm: number | null = null;
  readonly ops: Ops = { get: 0, put: 0, delete: 0, deleteAll: 0, setAlarm: 0, deleteAlarm: 0 };

  async get<T>(key: string): Promise<T | undefined> {
    this.ops.get++;
    const v = this.data.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async put(key: string, value: unknown): Promise<void> {
    this.ops.put++;
    this.data.set(key, structuredClone(value));
  }
  async delete(keys: string | string[]): Promise<boolean | number> {
    const list = Array.isArray(keys) ? keys : [keys];
    this.ops.delete += list.length;
    let n = 0;
    for (const k of list) if (this.data.delete(k)) n++;
    return Array.isArray(keys) ? n : n > 0;
  }
  async deleteAll(): Promise<void> {
    this.ops.deleteAll++;
    this.data.clear();
  }
  async setAlarm(at: number): Promise<void> {
    this.ops.setAlarm++;
    this.alarm = at;
  }
  async deleteAlarm(): Promise<void> {
    this.ops.deleteAlarm++;
    this.alarm = null;
  }
  async getAlarm(): Promise<number | null> {
    return this.alarm;
  }
}

class FakeCtx {
  readonly storage = new FakeStorage();
  readonly sockets: FakeSocket[] = [];
  readonly waits: Promise<unknown>[] = [];
  ready: Promise<unknown> = Promise.resolve();

  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T> {
    const p = fn();
    this.ready = p;
    return p;
  }
  /** Open sockets (the runtime stops listing a socket once it has closed). */
  getWebSockets(): FakeSocket[] {
    return this.sockets.filter((s) => !s.closed);
  }
  getTags(ws: FakeSocket): string[] {
    return ws.tags;
  }
  waitUntil(p: Promise<unknown>): void {
    this.waits.push(p);
  }
}

/** The Lobby object, as far as a screen uses it. */
export class FakeLobby {
  readonly listings = new Map<string, Partial<Listing>>();
  readonly removed: string[] = [];
  readonly calls: Record<string, number> = {};

  private count(method: string) {
    this.calls[method] = (this.calls[method] ?? 0) + 1;
  }
  async update(code: string, patch: Partial<Listing>): Promise<void> {
    this.count("update");
    this.listings.set(code, { ...this.listings.get(code), ...patch });
  }
  async remove(code: string): Promise<void> {
    this.count("remove");
    this.listings.delete(code);
    this.removed.push(code);
  }
  async recode(oldCode: string, newCode: string): Promise<boolean> {
    this.count("recode");
    this.listings.set(newCode, this.listings.get(oldCode) ?? {});
    this.listings.delete(oldCode);
    return true;
  }
}

/** One viewer's device: a token, and the socket of its current connection. */
export class Client {
  ws!: FakeSocket;
  constructor(
    readonly screen: TestScreen,
    readonly token: string,
    readonly id: string,
    public name: string,
  ) {}

  /** Messages of a type this connection received. */
  got(type: string): Msg[] {
    return this.ws.sent.filter((m) => m.type === type);
  }
  last(type: string): Msg | undefined {
    return this.got(type).at(-1);
  }
  /** The error this connection was rejected with, if it was closed with 4001. */
  get rejected(): string | null {
    return this.ws.closed?.code === 4001 ? this.ws.closed.reason : null;
  }
  get welcomed(): boolean {
    return this.got("welcome").length > 0;
  }
  send(type: string, data: object = {}): Promise<void> {
    return this.screen.send(this.ws, type, data);
  }
}

let tokens = 0;

export class TestScreen {
  readonly ctx = new FakeCtx();
  readonly lobby = new FakeLobby();
  obj: ScreenDO;
  /** Every message type sent by the client sockets, for the budget. */
  readonly received: Record<string, number> = {};
  connections = 0;
  /** Alarm invocations (each is a billed Durable Object request). */
  alarms = 0;

  private constructor(readonly init: ScreenInit) {
    this.obj = this.newObject();
  }

  private newObject(): ScreenDO {
    const env = { LOBBY: { idFromName: () => "lobby", get: () => this.lobby } };
    return new ScreenDO(this.ctx as unknown as DurableObjectState, env as unknown as Env);
  }

  /** The runtime evicts the object (a deploy, or idle) and makes a new one from storage; sockets stay connected. */
  async reload(): Promise<void> {
    this.obj = this.newObject();
    await this.ctx.ready;
  }

  get code(): string {
    return this.init.code;
  }

  /** A new screen, as `POST /screens` makes one. Call after vi.useFakeTimers(). */
  static async create(opts: Partial<ScreenInit> = {}): Promise<TestScreen> {
    const t = new TestScreen({
      screenId: "0".repeat(64),
      code: "7K3QXM",
      name: "Movie night",
      visibility: "public",
      hidden: false,
      password: null,
      maxViewers: 10,
      claim: "claim-" + "c".repeat(32),
      ...opts,
    });
    await t.ctx.ready;
    await t.obj.init(t.init);
    return t;
  }

  /** A device with its own token (same token = same viewer). */
  async device(name: string): Promise<Client> {
    const token = (++tokens).toString(16).padStart(32, "a");
    return new Client(this, token, (await sha256Hex(token)).slice(0, 12), name);
  }

  /** Opens a connection for the client and sends `hello`. */
  async join(c: Client, opts: { password?: string; claim?: boolean; protocol?: number; code?: string } = {}): Promise<Client> {
    c.ws = new FakeSocket(["code:" + (opts.code ?? this.code)]);
    this.ctx.sockets.push(c.ws);
    this.connections++;
    await this.send(c.ws, "hello", {
      protocol: opts.protocol ?? 1,
      token: c.token,
      name: c.name,
      device: "web",
      ...(opts.password === undefined ? {} : { password: opts.password }),
      ...(opts.claim ? { claim: this.init.claim } : {}),
    });
    return c;
  }

  /** The host: creates the screen's owner with the one-time claim. */
  async host(name = "Host"): Promise<Client> {
    return this.join(await this.device(name), { claim: true });
  }

  async send(ws: FakeSocket, type: string, data: object = {}): Promise<void> {
    this.received[type] = (this.received[type] ?? 0) + 1;
    await this.obj.webSocketMessage(ws as unknown as WebSocket, JSON.stringify({ type, data }));
    await this.settle();
  }

  /** The connection drops without `leave` (network loss, closed laptop). */
  async drop(c: Client): Promise<void> {
    c.ws.closed ??= { code: 1006, reason: "" };
    await this.obj.webSocketClose(c.ws as unknown as WebSocket, 1006, "");
    await this.settle();
  }

  async settle(): Promise<void> {
    while (this.ctx.waits.length) await Promise.all(this.ctx.waits.splice(0));
  }

  get alarm(): number | null {
    return this.ctx.storage.alarm;
  }

  /** True once the screen has deleted itself. */
  get gone(): boolean {
    return this.ctx.storage.data.size === 0 && this.ctx.storage.alarm === null;
  }

  /** Moves the clock to `t`, firing every alarm due on the way, at its time, as the runtime would. */
  async runUntil(t: number): Promise<void> {
    for (let i = 0; i < 10_000; i++) {
      const at = this.ctx.storage.alarm;
      if (at === null || at > t) break;
      vi.setSystemTime(Math.max(at, Date.now()));
      this.ctx.storage.alarm = null; // the runtime clears an alarm as it fires it
      this.alarms++;
      await this.obj.alarm();
      await this.settle();
    }
    vi.setSystemTime(Math.max(t, Date.now()));
  }

  /** Moves the clock on by `ms`, firing alarms on the way. */
  advance(ms: number): Promise<void> {
    return this.runUntil(Date.now() + ms);
  }
}
