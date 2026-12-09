# Theatre runbook

How to keep the theatres running: health, logs, deploys and rollbacks, secrets, quota, adding and retiring a theatre,
and what one theatre can carry on the free plan. Behaviour is in the [wiki spec](https://github.com/Sriharan-S/kino-enhanced/wiki/docs)
(§4, §6.5, §20); the wire format in [`../protocol`](../protocol/README.md); setup in [README.md](README.md).

Nothing here needs, or should contain, a secret value, an account id or an e-mail address. Each theatre is its own
Cloudflare account; its Worker is `kino-<id>` (for example `kino-aurora`), and the list of theatres is
[`../directory/public/servers.json`](../directory/public/servers.json).

## 1. Health

**`GET /info`** on each theatre (the URLs are in `servers.json`):

```bash
for u in $(node -e "for (const t of require('../directory/public/servers.json').theatres) console.log(t.url)"); do
  curl -s "$u/info"; echo
done
```

| Field | Look for |
|---|---|
| `status` | `ok`. `degraded`: that Worker instance saw at least 3 Durable Object calls fail within a minute with none succeeding since, or the theatre is being drained (`THEATRE_STATUS`, §4). `quota_exhausted`: a Durable Object call failed on a free-plan limit in the last 5 minutes (§5). Clients create new screens only on `ok` theatres; joining is unaffected. |
| `deployedAt` | The deploy you expect (set by `scripts/deploy.mjs`). |
| `protocol`, `minProtocol`, `features` | What released clients need (`minProtocol <= 1 <= protocol`). |

`/info` never calls a Durable Object, and each Worker instance keeps its own record, so `status` is best effort: one
answer of `ok` doesn't prove the Durable Objects are fine. The **smoke test** does:

```bash
npm run smoke -- https://kino-<id>.<subdomain>.workers.dev     # about 30 s; creates and closes a few screens
```

No answer at all, or a Cloudflare error page instead of JSON, usually means the Worker's own daily requests are used
up (§5) or Cloudflare has an incident (<https://www.cloudflarestatus.com>).

## 2. Logs

Each theatre writes **one JSON line per event** (`src/log.ts`), so Workers Logs can filter on the fields. Lines never
carry tokens, passwords, names, chat, screen codes or addresses.

| `event` | Level | Fields | Means |
|---|---|---|---|
| `worker.error` | error | `route` (`lobby`, `create`, `resolve`, `subs`, `ws`), `quota`, `error`, `stack` | A request failed with a 500 (or a 503 if `quota` is true). Every one is worth reading. |
| `screen.error` | error | `during` (a message type or `alarm`), `error`, `stack` | A screen's handler threw. An alarm that throws is retried by Cloudflare. |
| `create.refused` | warn / error | `code`, `reason` | `rate_limited`: someone created 30 screens in 10 minutes. `internal`: no free screen code (should never happen). |
| `screen.rejected` | warn | `code` | A join was refused (`update_required`, `banned`, `not_found`, `rate_limited`, `wrong_password`, `full`), or a connection was closed (`kicked`, `banned`, `rate_limited` for flooding, `bad_request` for not starting with `hello`). |
| `screen.closed` | info | `why` (`empty`, `host_absent`, `host_closed`), `viewers`, `minutes` | A screen closed, with how many were still connected and how old it was. |

**Dashboard:** in the theatre's Cloudflare account, **Workers & Pages**, `kino-<id>`, **Logs** (Workers Logs; enabled
by `observability` in `wrangler.jsonc`). Search for `worker.error` or `screen.error`, or filter by the `event` field.
Per-request invocation logs are off (`invocation_logs: false`): every WebSocket message would be one, the free plan's
daily log allowance (200,000 events when this was written) would run out after a busy hour or two and Cloudflare would
fall back to a 1% sample, and request URLs carry screen codes. The JSON lines above are still kept, and request counts
and error rates are in **Metrics**.

**Live:** `wrangler tail` with that account's credentials (the same two variables the deploy uses; the token needs the
**Workers Tail: Read** permission as well as the deploy's two):

```bash
export CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=...   # from accounts/<id>.env, never pasted into a file you commit
npx wrangler tail kino-<id> --format pretty
npx wrangler tail kino-<id> --format json --search worker.error
```

**After every deploy** (CI's smoke test has passed by then): check the Logs of the canary (the first theatre in
`servers.json`) for `worker.error` and `screen.error` over the next 10 minutes. A burst of
`Durable Object reset because its code was updated` errors right after a deploy is the deploy window (new Worker, old
objects) and stops on its own.

## 3. Deploys

Pushing to `main` deploys. GitHub Actions (`.github/workflows/ci.yml`) runs the checks (typecheck, format, unit and
contract tests, a local `wrangler dev` with the smoke test, the protocol examples), then, if the push changed
`theatre/` or `protocol/` (Markdown aside), deploys every theatre in `servers.json` **in order, one at a time**: each
job runs `scripts/deploy.mjs <id> <Name>` (it waits until `/info.deployedAt` shows the new deploy) and then the smoke
test against that live theatre. A failure stops the rest, so the first theatre is the canary. A manual run (**Actions**,
**CI**, **Run workflow**) deploys every theatre even without changes.

Each theatre's credentials are a GitHub **environment** named `theatre-<id>` with two secrets, `CLOUDFLARE_API_TOKEN`
and `CLOUDFLARE_ACCOUNT_ID` ([README.md](README.md) shows how to make the token). Only the deploy job can read them.

To see what ran: `https://github.com/Sriharan-S/kino-enhanced/actions`, or unauthenticated
`curl -s "https://api.github.com/repos/Sriharan-S/kino-enhanced/actions/runs?per_page=3"` (60 requests an hour).

**Deploy window:** for a short while after a deploy, a new Worker can talk to a Durable Object still running the
previous code (and the other way round). Calls between them must tolerate a missing method or field: see `routeCode()`
in `src/index.ts` and `normalise()` in `src/screen.ts`. Released clients must keep working, so changes are additive
(new optional fields, new message types, new entries in `features`).

**By hand** (emergency only; CI is the normal path): `npm run deploy -- <id> <Name>` with `accounts/<id>.env` present,
then `npm run smoke -- <url>`.

## 4. Roll back

1. List the Worker's versions and deployments (same credentials as `wrangler tail`):
   ```bash
   npx wrangler deployments list --name kino-<id>
   ```
2. Roll back to the last good version (the newest deploy before the bad one; without an id Wrangler offers the
   previous one):
   ```bash
   npx wrangler rollback <version-id> --name kino-<id> --message "why"
   ```
3. Check `/info` (`deployedAt` goes back to the old deploy's time) and run the smoke test against it.
4. **Revert the bad commit on `main`** (`git revert`, push). Otherwise the next push to `main` deploys it again. The
   revert's own deploy brings every theatre to the same code.

Cloudflare won't roll back across a Durable Object migration (a new `migrations` tag in `wrangler.jsonc`). Stored
screens survive a rollback: the older code keeps fields it doesn't know, and `normalise()` fills in any it expects.

**Drain instead of rolling back** when a theatre is only misbehaving under load: see §6.

## 5. Quota

The free plan resets daily at 00:00 UTC. What runs out, and what clients see:

| Limit (per account, per day) | When it runs out |
|---|---|
| Worker requests (100,000) | Cloudflare answers instead of the theatre (error 1027): `/info` fails, so clients show the theatre as unavailable and create screens elsewhere. Messages on open WebSockets go to the Durable Object and are not Worker requests. |
| Durable Object requests (100,000), rows written (100,000), rows read (5 million), duration (13,000 GB-s) | Calls to the objects fail: `/lobby`, joins and creates get `503 quota_exhausted`, `/info` says `quota_exhausted`. |
| Durable Object storage (5 GB in all) | Writes fail with `SQLITE_FULL`; reported the same way. Screens delete their storage when they close, so this means something is leaking. |

**What to do:**

1. Nothing urgent: clients stop creating screens there by themselves, and screens on other theatres are unaffected.
2. Look at the account's usage: **Workers & Pages**, `kino-<id>`, **Metrics** (requests, errors), and the Durable
   Objects metrics (requests, duration, rows read and written) under **Storage & Databases**, **Durable Objects**.
   Compare with §7: which limit was hit, and is it screens (requests, rows written) or the lobby (requests from
   `/lobby` polling)?
3. If it happens on ordinary days, add a theatre (§6): load spreads because clients create new screens on the
   fastest usable theatre.
4. If one client or address is behind it, the logs show it (`create.refused`, `screen.rejected` with `rate_limited`).

## 6. Secrets, draining, adding and retiring

**Rotate a theatre's API token:** in that Cloudflare account make a new token with the same permissions (README), put
it in the GitHub environment `theatre-<id>` as `CLOUDFLARE_API_TOKEN` (and in your local `accounts/<id>.env`, which is
git-ignored), run CI by hand to prove it deploys, then delete the old token in Cloudflare. Do it at once if a token
may have leaked: one token reaches one theatre only.

**Drain a theatre** (stop new screens there, keep the ones running): set the Worker secret `THEATRE_STATUS` to
`degraded`. Secrets apply within seconds and survive deploys (a dashboard variable would be overwritten by the next
deploy):

```bash
echo degraded | npx wrangler secret put THEATRE_STATUS --name kino-<id>
npx wrangler secret delete THEATRE_STATUS --name kino-<id>      # back to normal
```

While drained the CI smoke test still passes (it warns that the status isn't `ok`).

**Add a theatre:** a new free Cloudflare account; its token (README); a GitHub environment `theatre-<id>` with the two
secrets; a line in `servers.json` (unique `id` and `name`, named after the sky) and in the clients' bundled lists; push.
The push deploys it and the directory.

**Retire a theatre:** drain it; wait until its lobby is empty and at least 15 minutes more (screens close by
themselves, §6.5 of the spec); remove it from `servers.json` and the clients' bundled lists and push; delete its GitHub
environment, and later the Worker (`npx wrangler delete --name kino-<id>`) and the token. Clients that still have it in
a cached list see it as unavailable.

## 7. What one theatre can carry (free-tier budget, C-1.9)

Measured on 2026-12-09 against the free plan's daily allowances (Workers Free: 100,000 Worker requests; Durable
Objects: 100,000 requests, 100,000 rows written, 5 million rows read, 13,000 GB-s):

| Per screen-hour, 10 viewers | Count | Free plan allows (screen-hours a day) |
|---|---|---|
| Incoming WebSocket messages | 1,520 (2/3 clock pings, 1/5 RTT reports) | — (billed at 20:1 in the next row) |
| Outgoing WebSocket messages | 6,240 | not billed |
| Durable Object requests | 116 (messages / 20, connections, Lobby calls, alarms) | **about 860** |
| Rows written | 166 (state, chat and alarm writes, Lobby updates) | **about 600: the binding limit** |
| Worker requests | 20 (WebSocket upgrades, `/resolve`) | about 5,000 |
| Durable Object time | at most 1.9 GB-s | about 6,700 |

So one theatre carries about **600 screen-hours a day with 10 viewers** (more with fewer viewers: the per-viewer clock
re-sync is most of the traffic). The lobby is extra: every open lobby polls `/lobby` on every theatre every 15 s, 240
Worker requests and 240 Durable Object requests an hour per theatre, about two screen-hours' worth per person-hour in
the lobby.

**Method.** `test/budget.test.ts` runs a scripted 2-hour screen through the real `ScreenDO` (in Node, with fakes of
storage, sockets and the Lobby and a fake clock; `test/harness.ts`) and counts every billed operation: 10 viewers
joining 20 s apart, each with an 8-ping clock burst on joining and a 3-ping re-sync plus an RTT report every 2 minutes
(the clients' cadence, §14.3), one dropped and restored connection per viewer per hour, two 55-minute items with four
pauses and four seeks (half the viewers report catching up and back each time), a chat message a minute, a GIF every
10 minutes, 30 reactions an hour and a ready check. Counting rules: incoming messages at 20:1, plus each WebSocket
connection, each Lobby call and each alarm, are Durable Object requests; each storage put, delete and `setAlarm` and each
Lobby update is a row written. Durable Object time is bounded with `scripts/budget.mjs` against a local `wrangler dev`
(10 viewers: send to last viewer received, median 5–12 ms, p95 under 30 ms, network included), taken as 10 ms per
message, alarm or Lobby call, at 128 MB.

```bash
KINO_BUDGET=1 npx vitest run test/budget.test.ts        # prints the table; the test also guards the totals
node scripts/budget.mjs http://127.0.0.1:8790 --viewers=10 --rounds=30
```

**Not yet checked:** that the dashboard of a deployed theatre agrees (a scripted session against a live theatre, then
the account's Durable Object metrics). Two assumptions to confirm there: a key-value `put` on SQLite-backed storage
writes one row, and an alarm invocation is one request.
