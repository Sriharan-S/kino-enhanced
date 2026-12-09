// Lifecycle timers (C-5.12, §6.5): the 5-minute empty close, the 15-minute host-absent close, one alarm for every
// deadline, and what closing removes. Driven with a fake clock through the screen's real alarm handler.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestScreen } from "./harness";

const MIN = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000);
});
afterEach(() => {
  vi.useRealTimers();
});

function expectClosed(t: TestScreen) {
  expect(t.gone).toBe(true); // all storage and the alarm deleted
  expect(t.lobby.removed).toEqual([t.code]); // the listing is removed and the code freed
}

describe("no viewer connected for 5 minutes (C-5.12)", () => {
  it("closes a screen nobody ever joins", async () => {
    const t = await TestScreen.create();
    const created = Date.now();
    expect(t.alarm).toBe(created + 5 * MIN);
    await t.runUntil(created + 5 * MIN - 1);
    expect(t.gone).toBe(false);
    await t.runUntil(created + 5 * MIN);
    expectClosed(t);
  });

  it("closes 5 minutes after the last viewer leaves", async () => {
    const t = await TestScreen.create();
    const host = await t.host();
    await t.advance(30 * MIN); // a long session keeps it open
    expect(t.gone).toBe(false);
    await host.send("leave");
    const left = Date.now();
    await t.runUntil(left + 5 * MIN - 1);
    expect(t.gone).toBe(false);
    await t.runUntil(left + 5 * MIN);
    expectClosed(t);
  });

  it("counts a dropped connection as gone (the reconnect grace doesn't keep the screen open)", async () => {
    const t = await TestScreen.create();
    const host = await t.host();
    await t.drop(host);
    const dropped = Date.now();
    await t.runUntil(dropped + 5 * MIN);
    expectClosed(t);
  });

  it("stays open when someone comes back within the 5 minutes", async () => {
    const t = await TestScreen.create();
    const host = await t.host();
    await host.send("leave");
    await t.advance(4 * MIN);
    await t.join(host);
    await t.advance(10 * MIN);
    expect(t.gone).toBe(false);
    expect(host.ws.closed).toBeNull();
  });
});

describe("host and every co-host absent for 15 minutes (C-5.12)", () => {
  it("closes with the reason, telling everyone still connected", async () => {
    const t = await TestScreen.create();
    const host = await t.host();
    const ann = await t.join(await t.device("Ann"));
    await t.drop(host);
    const dropped = Date.now();

    await t.runUntil(dropped + 15 * MIN - 1);
    expect(t.gone).toBe(false);
    expect(ann.ws.closed).toBeNull();

    await t.runUntil(dropped + 15 * MIN);
    expect(ann.last("error")?.data).toEqual({ code: "closed", message: "the host has left, so the screen closed" });
    expect(ann.ws.closed).toEqual({ code: 4001, reason: "closed" });
    expectClosed(t);
  });

  it("counts an explicit leave the same as a drop", async () => {
    const t = await TestScreen.create();
    const host = await t.host();
    const ann = await t.join(await t.device("Ann"));
    await host.send("leave");
    await t.advance(15 * MIN);
    expect(ann.rejected).toBe("closed");
    expectClosed(t);
  });

  it("stays open while a co-host is present, and closes 15 minutes after the last one goes", async () => {
    const t = await TestScreen.create();
    const host = await t.host();
    const ann = await t.join(await t.device("Ann"));
    const bob = await t.join(await t.device("Bob"));
    await host.send("cohosts.set", { viewers: [ann.id] });
    await host.send("leave");
    await t.advance(40 * MIN);
    expect(t.gone).toBe(false);

    await ann.send("leave");
    const gone = Date.now();
    await t.runUntil(gone + 15 * MIN - 1);
    expect(t.gone).toBe(false);
    await t.runUntil(gone + 15 * MIN);
    expect(bob.rejected).toBe("closed");
    expectClosed(t);
  });

  it("starts again from zero when the host comes back", async () => {
    const t = await TestScreen.create();
    const host = await t.host();
    await t.join(await t.device("Ann"));
    await t.drop(host);
    await t.advance(10 * MIN);
    await t.join(host);
    await t.advance(10 * MIN);
    await t.drop(host);
    const dropped = Date.now();
    await t.runUntil(dropped + 15 * MIN - 1);
    expect(t.gone).toBe(false);
    await t.runUntil(dropped + 15 * MIN);
    expectClosed(t);
  });
});

describe("one alarm for every deadline (C-5.12)", () => {
  it("is always set to the earliest pending deadline", async () => {
    const t = await TestScreen.create();
    const host = await t.host();
    expect(t.alarm).toBeNull(); // host present, nothing pending

    await t.join(await t.device("Ann"));
    await host.send("ready.start");
    const started = Date.now();
    expect(t.alarm).toBe(started + 30_000); // the ready check's deadline

    await t.advance(10_000);
    await t.drop(host);
    const dropped = Date.now();
    expect(t.alarm).toBe(started + 30_000); // still first: before the host's reconnect grace ends

    await t.runUntil(started + 30_000);
    expect(t.alarm).toBe(dropped + 60_000); // then the grace

    await t.runUntil(dropped + 60_000);
    expect(t.alarm).toBe(dropped + 15 * MIN); // then the host-absent close (the empty close isn't pending: Ann is here)
  });

  it("closes on screen.close at once, with the alarm and storage deleted", async () => {
    const t = await TestScreen.create();
    const host = await t.host();
    const ann = await t.join(await t.device("Ann"));
    await ann.send("leave");
    expect(t.alarm).toBeNull();
    const bob = await t.join(await t.device("Bob"));
    await host.send("screen.close");
    expect(bob.last("error")?.data).toEqual({ code: "closed", message: "the host closed the screen" });
    expect(host.rejected).toBe("closed");
    expectClosed(t);
  });
});
