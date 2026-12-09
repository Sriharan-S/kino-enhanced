// GET /info's status (C-1.4, §4.3): what the theatre can honestly report without calling a Durable Object.
import { describe, expect, it } from "vitest";
import { HEALTH, isQuotaError, newHealth, noteFailure, noteSuccess, status } from "../src/health";

const T = 1_800_000_000_000;

describe("health rules", () => {
  it("is ok with no failures, or with a success after them", () => {
    const h = newHealth();
    expect(status(h, T)).toBe("ok");
    for (let i = 0; i < 5; i++) noteFailure(h, new Error("boom"), T + i);
    expect(status(h, T + 10)).toBe("degraded");
    noteSuccess(h, T + 11);
    expect(status(h, T + 12)).toBe("ok");
  });

  it("is degraded after 3 failures within a minute, with no success since", () => {
    const h = newHealth();
    noteFailure(h, new Error("a"), T);
    noteFailure(h, new Error("b"), T + 1_000);
    expect(status(h, T + 2_000)).toBe("ok"); // one or two failures are noise
    noteFailure(h, new Error("c"), T + 2_000);
    expect(status(h, T + 2_000)).toBe("degraded");
    expect(status(h, T + HEALTH.windowMs)).toBe("ok"); // the first failure has left the window
  });

  it("is quota_exhausted after a free-plan limit error, for 5 minutes or until a call succeeds", () => {
    const h = newHealth();
    noteFailure(h, new Error("Exceeded allowed volume of requests in Durable Objects free tier."), T);
    expect(status(h, T + 1)).toBe("quota_exhausted");
    expect(status(h, T + HEALTH.quotaMs - 1)).toBe("quota_exhausted");
    expect(status(h, T + HEALTH.quotaMs)).toBe("ok");

    noteFailure(h, new Error("SQLITE_FULL: database or disk is full"), T + 10 * 60_000);
    expect(status(h, T + 10 * 60_000 + 1)).toBe("quota_exhausted");
    noteSuccess(h, T + 10 * 60_000 + 2);
    expect(status(h, T + 10 * 60_000 + 3)).toBe("ok");
  });

  it("tells quota errors from others", () => {
    expect(isQuotaError(new Error("Exceeded allowed duration in Durable Objects free tier."))).toBe(true);
    expect(isQuotaError(new Error("Your account has exceeded the daily limit"))).toBe(true);
    expect(isQuotaError(new Error("database or disk is full: SQLITE_FULL"))).toBe(true);
    expect(isQuotaError(new Error("Network connection lost."))).toBe(false);
    expect(isQuotaError(new TypeError("x is not a function"))).toBe(false);
  });

  it("follows the operator's THEATRE_STATUS switch; a quota error still wins", () => {
    const h = newHealth();
    expect(status(h, T, "degraded")).toBe("degraded");
    expect(status(h, T, "quota_exhausted")).toBe("quota_exhausted");
    expect(status(h, T, "ok")).toBe("ok");
    expect(status(h, T, "nonsense")).toBe("ok");
    noteFailure(h, new Error("Exceeded allowed volume of requests in Durable Objects free tier."), T);
    expect(status(h, T + 1, "degraded")).toBe("quota_exhausted");
  });
});

describe("GET /info", async () => {
  const worker = (await import("../src/index")).default;

  /** A Worker env whose Lobby calls do what `lobby` says. */
  function env(lobby: Record<string, (...args: unknown[]) => unknown>, extra: Record<string, string> = {}): Env {
    return {
      THEATRE_ID: "test",
      THEATRE_NAME: "Test",
      DEPLOYED_AT: "dev",
      LOBBY: { idFromName: () => "lobby", get: () => lobby },
      ...extra,
    } as unknown as Env;
  }
  const get = async (e: Env, path: string) => {
    const res = await worker.fetch(new Request(`https://theatre.test${path}`), e);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  it("has the fields of §4.3 and the protocol README", async () => {
    const info = await get(env({}), "/info");
    expect(info.status).toBe(200);
    expect(Object.keys(info.body).sort()).toEqual(["deployedAt", "features", "id", "minProtocol", "name", "protocol", "status", "time"]);
    expect(info.body.status).toBe("ok");
  });

  it("reports what the Worker saw of its Durable Object calls", async () => {
    // One module instance per test file: start from a success so earlier tests don't leak in.
    const ok = env({ list: async () => [] });
    expect((await get(ok, "/lobby")).status).toBe(200);
    expect((await get(ok, "/info")).body.status).toBe("ok");

    const failing = env({
      list: async () => {
        throw new Error("Durable Object reset because its code was updated.");
      },
    });
    for (let i = 0; i < 3; i++) expect((await get(failing, "/lobby")).status).toBe(500);
    expect((await get(ok, "/info")).body.status).toBe("degraded");
    await get(ok, "/lobby");
    expect((await get(ok, "/info")).body.status).toBe("ok");

    const quota = env({
      list: async () => {
        throw new Error("Exceeded allowed volume of requests in Durable Objects free tier.");
      },
    });
    const refused = await get(quota, "/lobby");
    expect(refused.status).toBe(503);
    expect((refused.body.error as { code: string }).code).toBe("quota_exhausted");
    expect((await get(ok, "/info")).body.status).toBe("quota_exhausted");
    await get(ok, "/lobby");
    expect((await get(ok, "/info")).body.status).toBe("ok");
  });

  it("reports the operator's THEATRE_STATUS", async () => {
    expect((await get(env({}, { THEATRE_STATUS: "degraded" }), "/info")).body.status).toBe("degraded");
  });
});
