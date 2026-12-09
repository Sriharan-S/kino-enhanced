// Free-tier budget, measured (C-1.9): a scripted 2-hour screen with 10 viewers following the clients' real cadence, run
// through the real ScreenDO with a fake clock, counting every billed operation. The counts are exact for this script;
// RUNBOOK.md turns them into screen-hours per day. The assertions are a budget guard: a change that makes a screen much
// chattier or write much more fails here. Set KINO_BUDGET=1 to print the table.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type Client, TestScreen } from "./harness";

const MIN = 60_000;
const VIEWERS = 10;
const HOURS = 2;

/** The clients' cadence (web `core/session.ts` and `core/sync.ts`; Windows and Android follow the same rules, §14.3). */
const CADENCE = {
  burstPings: 8, // on join and reconnect
  resyncEveryMs: 2 * MIN, // then 3 pings and an rtt report
  resyncPings: 3,
};

interface Counts {
  incoming: Record<string, number>;
  incomingTotal: number;
  outgoing: number;
  connections: number;
  newJoins: number;
  alarms: number;
  lobbyCalls: number;
  rowsWritten: number;
  rowsRead: number;
}

let counts: Counts;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const S = 1_800_000_000_000;
  vi.setSystemTime(S);
  const t = await TestScreen.create({ maxViewers: VIEWERS });
  const viewers: Client[] = [];
  const online = new Set<Client>();
  const events: { at: number; run: () => Promise<void> }[] = [];
  const at = (ms: number, run: () => Promise<void>) => events.push({ at: ms, run });

  async function connect(c: Client, first: boolean) {
    if (first && viewers.length === 0) await t.join(c, { claim: true });
    else await t.join(c);
    online.add(c);
    for (let i = 0; i < CADENCE.burstPings; i++) await c.send("ping", { t0: i });
    await c.send("rtt", { value: 40 });
    await c.send("status", { value: "catching" });
    await c.send("status", { value: "sync" });
  }

  // Joins, 20 s apart; each viewer re-syncs its clock every 2 minutes from then on.
  for (let i = 0; i < VIEWERS; i++) {
    const joinAt = i * 20_000;
    at(joinAt, async () => {
      const c = await t.device(i === 0 ? "Host" : `Viewer ${i}`);
      await connect(c, true);
      viewers.push(c);
    });
    for (let r = joinAt + CADENCE.resyncEveryMs; r < HOURS * 60 * MIN; r += CADENCE.resyncEveryMs) {
      at(r, async () => {
        const c = viewers[i];
        if (!c || !online.has(c)) return;
        for (let p = 0; p < CADENCE.resyncPings; p++) await c.send("ping", { t0: p });
        await c.send("rtt", { value: 40 });
      });
    }
    // One dropped connection per viewer per hour (Wi-Fi, a sleeping laptop), back 5 s later.
    for (let h = 0; h < HOURS; h++) {
      const dropAt = h * 60 * MIN + 7 * MIN + i * 5 * MIN;
      at(dropAt, async () => {
        const c = viewers[i];
        if (!c || !online.has(c)) return;
        online.delete(c);
        await t.drop(c);
      });
      at(dropAt + 5_000, async () => {
        const c = viewers[i];
        if (c && !online.has(c)) await connect(c, false);
      });
    }
  }

  const host = () => viewers[0]!;
  /** After a timeline change about half the viewers catch up briefly (status catching, then sync). */
  const ripple = (ms: number) => {
    for (let i = 0; i < VIEWERS; i += 2) {
      at(ms + 500, async () => {
        const c = viewers[i];
        if (c && online.has(c)) await c.send("status", { value: "catching" });
      });
      at(ms + 3_000, async () => {
        const c = viewers[i];
        if (c && online.has(c)) await c.send("status", { value: "sync" });
      });
    }
  };

  at(3.5 * MIN, () => host().send("ready.start"));
  for (let i = 1; i < VIEWERS; i++) at(3.5 * MIN + 2_000 + i * 100, () => viewers[i]!.send("ready.answer", { id: 1, ready: true }));
  // Two 55-minute episodes; the theatre's alarm moves to the second one and pauses at the end.
  at(4 * MIN, () =>
    host().send("playlist.add", {
      items: [
        { kind: "local", name: "EP 01.mkv", duration: 55 * 60 },
        { kind: "local", name: "EP 02.mkv", duration: 55 * 60 },
      ],
    }),
  );
  at(4.5 * MIN, () => host().send("play"));
  ripple(4.5 * MIN);
  for (const m of [20, 40, 70, 90]) {
    at(m * MIN, () => host().send("pause"));
    ripple(m * MIN);
    at((m + 2) * MIN, () => host().send("play"));
    ripple((m + 2) * MIN);
  }
  for (const m of [30, 50, 80, 100]) {
    at(m * MIN, () => host().send("seek", { to: 600 }));
    ripple(m * MIN);
  }
  // Chat: a message a minute, a GIF every 10 minutes, 30 reactions an hour.
  for (let m = 5; m < HOURS * 60; m++) {
    at(m * MIN + 10_000, async () => {
      const c = viewers[m % VIEWERS];
      if (c && online.has(c)) await c.send("chat.send", { text: `message ${m}` });
    });
    if (m % 10 === 0)
      at(m * MIN + 20_000, async () => {
        const c = viewers[(m + 3) % VIEWERS];
        if (c && online.has(c)) await c.send("chat.gif", { url: "https://media.giphy.com/media/x/giphy.gif" });
      });
    if (m % 2 === 0)
      at(m * MIN + 30_000, async () => {
        const c = viewers[(m + 5) % VIEWERS];
        if (c && online.has(c)) await c.send("react", { emoji: "😂" });
      });
  }

  events.sort((a, b) => a.at - b.at);
  for (const e of events) {
    await t.runUntil(S + e.at);
    await e.run();
  }
  await t.runUntil(S + HOURS * 60 * MIN);

  const ops = t.ctx.storage.ops;
  const lobbyCalls = Object.values(t.lobby.calls).reduce((a, b) => a + b, 0);
  counts = {
    incoming: t.received,
    incomingTotal: Object.values(t.received).reduce((a, b) => a + b, 0),
    outgoing: t.ctx.sockets.reduce((n, s) => n + s.sent.length, 0),
    connections: t.connections,
    newJoins: VIEWERS,
    alarms: t.alarms,
    lobbyCalls,
    // Each put, delete and setAlarm is a row written; the Lobby's update/remove each write one row.
    rowsWritten: ops.put + ops.delete + ops.setAlarm + ops.deleteAlarm + lobbyCalls,
    rowsRead: ops.get,
  };
});

afterAll(() => {
  vi.useRealTimers();
});

describe("free-tier budget per screen-hour, 10 viewers (C-1.9)", () => {
  it("counts what a screen costs", () => {
    const perHour = (n: number) => n / HOURS;
    // Workers Free plan, Durable Objects (developers.cloudflare.com, 2026-12): 100,000 requests, 100,000 rows written,
    // 5 million rows read and 13,000 GB-s a day; the Worker itself 100,000 requests a day.
    // Durable Object requests: incoming WebSocket messages at 20:1, each WebSocket connection, each Lobby call (RPC),
    // each alarm.
    const doRequests = perHour(counts.incomingTotal / 20 + counts.connections + counts.lobbyCalls + counts.alarms);
    // Worker requests: each WebSocket upgrade and each /resolve before a first join.
    const workerRequests = perHour(counts.connections + counts.newJoins);
    const rowsWritten = perHour(counts.rowsWritten);
    // Busy time: at most 10 ms per incoming message, alarm or Lobby call (scripts/budget.mjs measured 5-12 ms median
    // send-to-last-receiver locally, network included), billed at 128 MB.
    const gbSeconds = perHour(counts.incomingTotal + counts.alarms + counts.lobbyCalls) * 0.01 * 0.125;
    const table = {
      "incoming messages / h": perHour(counts.incomingTotal),
      "outgoing messages / h (free)": perHour(counts.outgoing),
      "Durable Object requests / h": doRequests,
      "Worker requests / h": workerRequests,
      "rows written / h": rowsWritten,
      "GB-s / h (upper bound)": gbSeconds,
      "screen-hours/day by DO requests": 100_000 / doRequests,
      "screen-hours/day by rows written": 100_000 / rowsWritten,
      "screen-hours/day by duration": 13_000 / gbSeconds,
      "screen-hours/day by Worker requests": 100_000 / workerRequests,
    };
    if (process.env.KINO_BUDGET) {
      console.info(JSON.stringify(Object.fromEntries(Object.entries(counts.incoming).sort((a, b) => b[1] - a[1]))));
      console.table(Object.fromEntries(Object.entries(table).map(([k, v]) => [k, Math.round(v * 10) / 10])));
    }
    // Budget guard (about 1.5 times what this script measured on 2026-12-09).
    expect(perHour(counts.incomingTotal)).toBeLessThan(2_300); // measured 1,520
    expect(doRequests).toBeLessThan(175); // measured 116
    expect(rowsWritten).toBeLessThan(250); // measured 166
  });

  it("follows the clients' cadence: clock pings dominate, as §20 expects", () => {
    expect(counts.incoming.ping).toBeGreaterThan(counts.incomingTotal / 2);
  });
});
