// Join checks and their order (C-5.6, §6.4) and capacity with seats held for reconnecting viewers (C-5.10).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestScreen } from "./harness";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("join checks, in order (C-5.6)", () => {
  it("checks the protocol version before the ban list", async () => {
    const t = await TestScreen.create();
    const host = await t.host();
    const eve = await t.join(await t.device("Eve"));
    await host.send("viewer.ban", { viewer: eve.id });
    expect(eve.rejected).toBe("banned");

    expect((await t.join(eve, { protocol: 0 })).rejected).toBe("update_required");
    expect((await t.join(eve)).rejected).toBe("banned");
  });

  it("checks the ban list before the password", async () => {
    const t = await TestScreen.create({ visibility: "private", password: "popcorn" });
    const host = await t.host();
    const eve = await t.join(await t.device("Eve"), { password: "popcorn" });
    await host.send("viewer.ban", { viewer: eve.id });
    expect((await t.join(eve, { password: "wrong" })).rejected).toBe("banned");
    expect((await t.join(eve, { password: "popcorn" })).rejected).toBe("banned");
  });

  it("checks the password before capacity: a full private screen tells only those with the password that it is full", async () => {
    const t = await TestScreen.create({ visibility: "private", password: "popcorn", maxViewers: 2 });
    await t.host();
    await t.join(await t.device("Ann"), { password: "popcorn" });

    const stranger = await t.device("Eve");
    expect((await t.join(stranger)).rejected).toBe("wrong_password");
    expect(stranger.last("error")?.data).toEqual({ code: "wrong_password", message: "wrong password" });
    expect((await t.join(stranger, { password: "nope" })).rejected).toBe("wrong_password");
    expect((await t.join(stranger, { password: "popcorn" })).rejected).toBe("full");
  });

  it("counts wrong passwords on a full screen too, and limits them (rate_limited) before checking the password", async () => {
    const t = await TestScreen.create({ visibility: "private", password: "popcorn", maxViewers: 2 });
    await t.host();
    await t.join(await t.device("Ann"), { password: "popcorn" });
    const eve = await t.device("Eve");
    for (let i = 0; i < 5; i++) expect((await t.join(eve, { password: `guess${i}` })).rejected).toBe("wrong_password");
    expect((await t.join(eve, { password: "popcorn" })).rejected).toBe("rate_limited");
    await t.advance(60_000);
    expect((await t.join(eve, { password: "popcorn" })).rejected).toBe("full");
  });

  it("lets the owner and members in without the password; the owner even when full", async () => {
    const t = await TestScreen.create({ visibility: "private", password: "popcorn", maxViewers: 2 });
    const host = await t.host();
    const ann = await t.join(await t.device("Ann"), { password: "popcorn" });
    expect(ann.welcomed).toBe(true);

    // Ann (a member) comes back without the password: in.
    await ann.send("leave");
    expect((await t.join(ann)).welcomed).toBe(true);

    // The host leaves; Bob takes the second seat; the host is let in although the screen is full.
    await host.send("leave");
    const bob = await t.join(await t.device("Bob"), { password: "popcorn" });
    expect(bob.welcomed).toBe(true);
    const back = await t.join(host);
    expect(back.welcomed).toBe(true);
    expect(back.last("welcome")?.data.self.isHost).toBe(true);
    expect(back.last("welcome")?.data.viewers).toHaveLength(3);
  });

  it("refuses members for capacity like anyone else (only their own held seat is kept for them)", async () => {
    const t = await TestScreen.create({ maxViewers: 2 });
    await t.host();
    const ann = await t.join(await t.device("Ann"));
    await ann.send("leave"); // an explicit leave gives up the seat at once
    await t.join(await t.device("Bob"));
    expect((await t.join(ann)).rejected).toBe("full");
  });
});

describe("capacity and held seats (C-5.10)", () => {
  it("refuses a join with full when the screen is full", async () => {
    const t = await TestScreen.create({ maxViewers: 2 });
    const host = await t.host();
    await t.join(await t.device("Ann"));
    const bob = await t.join(await t.device("Bob"));
    expect(bob.rejected).toBe("full");
    expect(bob.last("error")?.data).toEqual({ code: "full", message: "screen is full" });
    expect(bob.welcomed).toBe(false);
    // Nobody else hears about the refused join.
    expect(host.got("chat").map((m) => m.data.text)).not.toContain("Bob joined");
    expect(t.lobby.listings.get(t.code)?.viewers).toBe(2);
  });

  it("holds a dropped viewer's seat for 60 s, then frees it", async () => {
    const t = await TestScreen.create({ maxViewers: 2 });
    const host = await t.host();
    const ann = await t.join(await t.device("Ann"));
    const dropped = Date.now();
    await t.drop(ann);
    expect(host.last("viewers")?.data.find((v: { id: string }) => v.id === ann.id)?.connected).toBe(false);

    // Ann's seat is held: Bob can't take it.
    const bob = await t.device("Bob");
    expect((await t.join(bob)).rejected).toBe("full");
    await t.runUntil(dropped + 59_000);
    expect((await t.join(bob)).rejected).toBe("full");

    // After the grace period it is free.
    await t.runUntil(dropped + 60_000);
    expect(host.last("chat")?.data.text).toBe("Ann left");
    expect((await t.join(bob)).welcomed).toBe(true);
  });

  it("gives the held seat back to the viewer it was held for", async () => {
    const t = await TestScreen.create({ maxViewers: 2 });
    const host = await t.host();
    const ann = await t.join(await t.device("Ann"));
    await t.drop(ann);
    await t.advance(30_000);
    const back = await t.join(ann);
    expect(back.welcomed).toBe(true);
    // A reconnect isn't a new join.
    expect(host.got("chat").filter((m) => m.data.text === "Ann joined")).toHaveLength(1);
    // Now full again, without anyone held.
    expect((await t.join(await t.device("Bob"))).rejected).toBe("full");
  });

  it("holds the host's seat too while the host reconnects", async () => {
    const t = await TestScreen.create({ maxViewers: 2 });
    const host = await t.host();
    await t.join(await t.device("Ann"));
    await t.drop(host);
    expect((await t.join(await t.device("Bob"))).rejected).toBe("full");
    expect((await t.join(host)).welcomed).toBe(true);
  });

  it("a second connection of the same viewer replaces the first and needs no seat", async () => {
    const t = await TestScreen.create({ maxViewers: 2 });
    await t.host();
    const ann = await t.join(await t.device("Ann"));
    const first = ann.ws;
    await t.join(ann);
    expect(first.closed).toEqual({ code: 4000, reason: "replaced by a newer connection" });
    expect(ann.welcomed).toBe(true);
  });

  it("lowering max viewers removes nobody; new joins get full", async () => {
    const t = await TestScreen.create({ maxViewers: 3 });
    const host = await t.host();
    const ann = await t.join(await t.device("Ann"));
    const bob = await t.join(await t.device("Bob"));
    await host.send("settings.update", { maxViewers: 2 });
    expect(ann.ws.closed).toBeNull();
    expect(bob.ws.closed).toBeNull();
    expect((await t.join(await t.device("Cat"))).rejected).toBe("full");
  });
});
