// Kino theatre Worker: HTTP routing and WebSocket hand-off to the screen's Durable Object.
import { normaliseCode, randomToken, screenCode, sha256Hex } from "./crypto";
import { isQuotaError, newHealth, noteFailure, noteSuccess, status } from "./health";
import { errorFields, logEvent } from "./log";
import { CREATE_LIMIT } from "./ratelimit";
import { cleanName, FEATURES, LIMITS, MIN_CLIENT_PROTOCOL, PROTOCOL_VERSION, ProtocolError, type Visibility } from "./protocol";

export { LobbyDO } from "./lobby";
export { ScreenDO } from "./screen";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });

const error = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

/** What this Worker instance has seen of its Durable Object calls, for /info's status (C-1.4, health.ts). */
const health = newHealth();

/** THEATRE_STATUS: an operator switch to drain a theatre ("degraded"), set as a Worker secret so deploys keep it. */
const configuredStatus = (env: Env) => (env as Env & { THEATRE_STATUS?: string }).THEATRE_STATUS;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    // Every route but /info and unknown ones calls a Durable Object; its outcome feeds /info's status.
    let route = "none";
    try {
      // GET /info
      if (request.method === "GET" && url.pathname === "/info") {
        return json({
          id: env.THEATRE_ID,
          name: env.THEATRE_NAME,
          protocol: PROTOCOL_VERSION,
          minProtocol: MIN_CLIENT_PROTOCOL,
          status: status(health, Date.now(), configuredStatus(env)),
          time: Date.now(),
          deployedAt: env.DEPLOYED_AT ?? null,
          features: FEATURES,
        });
      }

      // GET /lobby
      if (request.method === "GET" && url.pathname === "/lobby") {
        route = "lobby";
        const screens = await lobby(env).list();
        noteSuccess(health, Date.now());
        return json({
          theatre: { id: env.THEATRE_ID, name: env.THEATRE_NAME },
          // A private screen never shows what it is playing, whatever was stored (C-4.8).
          screens: screens.map(({ hidden: _hidden, ...l }) => ({ ...l, nowPlaying: l.visibility === "public" ? l.nowPlaying : null })),
        });
      }

      // POST /screens
      if (request.method === "POST" && url.pathname === "/screens") {
        route = "create";
        const res = await createScreen(request, env);
        noteSuccess(health, Date.now());
        return res;
      }

      // GET /resolve/<code>
      if (request.method === "GET" && parts[0] === "resolve" && parts[1]) {
        route = "resolve";
        const found = await lobby(env).resolve(normaliseCode(parts[1]));
        noteSuccess(health, Date.now());
        if (!found) return error(404, "not_found", "no screen with that code on this theatre");
        const l = found.listing;
        // screenId is internal (never shown in UI); the client needs it to derive its per-screen token.
        return json({
          code: l.code,
          screenId: found.screenId,
          name: l.name,
          visibility: l.visibility,
          requiresPassword: l.visibility === "private",
        });
      }

      // POST /screens/<code>/subs, GET /screens/<code>/subs/<id>  (shared subtitles; token in Authorization)
      if (parts[0] === "screens" && parts[1] && parts[2] === "subs" && parts.length <= 4) {
        // A retired code still routes here: the screen lets only its members in (C-6.11).
        route = "subs";
        const screenId = await routeCode(env, normaliseCode(parts[1]));
        if (!screenId) return error(404, "not_found", "no screen with that code on this theatre");
        const res = await env.SCREEN.get(env.SCREEN.idFromString(screenId)).fetch(request);
        noteSuccess(health, Date.now());
        const headers = new Headers(res.headers);
        for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
        return new Response(res.body, { status: res.status, headers });
      }

      // GET /screens/<code>/ws  (WebSocket upgrade)
      if (request.method === "GET" && parts[0] === "screens" && parts[1] && parts[2] === "ws") {
        if (request.headers.get("Upgrade") !== "websocket") return error(426, "bad_request", "expected a WebSocket upgrade");
        route = "ws";
        const screenId = await routeCode(env, normaliseCode(parts[1]));
        if (!screenId) return error(404, "not_found", "no screen with that code on this theatre");
        const res = await env.SCREEN.get(env.SCREEN.idFromString(screenId)).fetch(request);
        noteSuccess(health, Date.now());
        return res;
      }

      return error(404, "not_found", "unknown route");
    } catch (e) {
      if (e instanceof ProtocolError) return error(400, e.code, e.message);
      noteFailure(health, e, Date.now());
      const quota = isQuotaError(e);
      logEvent("error", "worker.error", { route, quota, ...errorFields(e) });
      if (quota) return error(503, "quota_exhausted", "this theatre has used up its free daily quota; try another theatre");
      return error(500, "internal", "internal error");
    }
  },
} satisfies ExportedHandler<Env>;

async function createScreen(request: Request, env: Env): Promise<Response> {
  // At most CREATE_LIMIT screens per address per window. Only a salted hash of the address is stored.
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  const who = (await sha256Hex(`${env.THEATRE_ID}:${ip}`)).slice(0, 32);
  if (!(await lobby(env).allowCreate(who, Date.now(), CREATE_LIMIT))) {
    logEvent("warn", "create.refused", { code: "rate_limited" });
    return error(429, "rate_limited", "too many screens created from here recently; try again in a few minutes");
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return error(400, "bad_request", "invalid JSON");
  }

  const name = cleanName(body.name, "name", LIMITS.screenName);
  const visibility: Visibility = body.visibility === "private" ? "private" : "public";
  const hidden = visibility === "private" && body.hidden === true;
  // Trimmed, as join and settings trim it: otherwise a password with a space at either end could never be entered.
  const password = typeof body.password === "string" ? body.password.trim() : null;
  if (visibility === "private" && (!password || password.length < 1 || password.length > LIMITS.password)) {
    return error(400, "bad_request", `private screens need a password (1-${LIMITS.password} characters)`);
  }
  const maxViewers =
    typeof body.maxViewers === "number" && Number.isInteger(body.maxViewers)
      ? Math.min(LIMITS.maxViewersCap, Math.max(2, body.maxViewers))
      : LIMITS.defaultMaxViewers;

  const id = env.SCREEN.newUniqueId();
  const screenId = id.toString();
  const claim = randomToken();

  // Reserve a unique code (retry on the rare collision).
  let code = "";
  for (let attempt = 0; attempt < 8 && !code; attempt++) {
    const candidate = screenCode();
    const ok = await lobby(env).register(screenId, {
      code: candidate,
      name,
      visibility,
      hidden,
      viewers: 0,
      maxViewers,
      host: null,
      nowPlaying: null,
    });
    if (ok) code = candidate;
  }
  if (!code) {
    logEvent("error", "create.refused", { code: "internal", reason: "no free screen code" });
    return error(503, "internal", "could not allocate a screen code");
  }

  await env.SCREEN.get(id).init({ screenId, code, name, visibility, hidden, password, maxViewers, claim });

  // screenId is internal (never shown in UI); clients use it only to derive their per-screen token.
  return json({ theatre: env.THEATRE_ID, code, screenId, claim }, 201);
}

/**
 * The screen a WebSocket or subtitle request goes to: its current code or a retired one (C-6.11). Just after a deploy
 * the Lobby object can still run the previous version, which has no route(); then only current codes route, as before.
 */
async function routeCode(env: Env, code: string): Promise<string | null> {
  try {
    return await lobby(env).route(code);
  } catch {
    return (await lobby(env).resolve(code))?.screenId ?? null;
  }
}

function lobby(env: Env) {
  return env.LOBBY.get(env.LOBBY.idFromName("lobby"));
}
