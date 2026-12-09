# Kino Theatre (Cloudflare Worker)

A **theatre** is one deployment of this Worker. It hosts screens and keeps their viewers in sync.
The wire format is in [`../protocol`](../protocol/README.md), and behaviour is described in the [wiki](https://github.com/Sriharan-S/kino-enhanced/wiki/docs).

| Piece | File | Role |
|---|---|---|
| Worker | `src/index.ts` | HTTP routes (`/info`, `/lobby`, `/screens`, `/resolve/<code>`) and WebSocket hand-off |
| `ScreenDO` | `src/screen.ts` | One Durable Object per screen: viewers, item, timeline anchor. Uses WebSocket Hibernation. |
| `LobbyDO` | `src/lobby.ts` | One per theatre: code → screen mapping plus the lobby listing (SQLite) |
| Anchor logic | `src/anchor.ts` | Pure play/pause/seek/re-anchor maths (unit tested) |
| Protocol | `src/protocol.ts` | Message types and validation |
| Disclosure | `src/disclose.ts` | Who gets the invite code, the lobby's "now playing", rename notices (unit tested) |

Everything runs on the Workers **free plan** (SQLite-backed Durable Objects).

Operations (health, logs, deploys and rollbacks, secrets, quota, adding and retiring theatres, and what a theatre can
carry on the free plan): [RUNBOOK.md](RUNBOOK.md).

## Develop

```bash
npm install
npm run dev        # local theatre on http://127.0.0.1:8787 (no Cloudflare account needed)
npm test           # unit tests
npm run typecheck
npm run smoke      # end-to-end checks against the running dev server
KINO_BUDGET=1 npx vitest run test/budget.test.ts   # free-tier cost of a scripted screen (RUNBOOK.md §7)
```

## Deploy a theatre

Each Cloudflare account hosts one theatre, which spreads the free-tier limits. Theatres are named after the sky
(Aurora, Nova, Orion, Lyra, Vega, Polaris…). Each has a unique id and name, and its Worker is `kino-<id>`.

**Theatres are deployed by GitHub Actions, not by hand.** The `deploy` job in `.github/workflows/ci.yml` runs after
every check passes, on a push to `main` that changes `theatre/` or `protocol/` (Markdown aside), or a manual run of CI
(**Actions**, **CI**, **Run workflow**). It deploys
the theatres listed in [`../directory/public/servers.json`](../directory/public/servers.json), in that order and one
at a time, and smoke-tests each one live; a failure stops the rest, so the first (Aurora) is the canary.

Each theatre's Cloudflare account is a GitHub **environment** named `theatre-<id>` holding two secrets. Setting one up:

1. In that Cloudflare account: **My Profile**, **API Tokens** (newer layout: profile icon, **Settings**, **User
   settings**, **API credentials**, **API tokens**), **Create Token**, **Create Custom Token**. Two permissions:
   **Account / Workers Scripts / Edit** and **Account / Account Settings / Read**; **Account Resources**: Include,
   only this account; no zone resources (theatres are on workers.dev). Copy the token (shown once). The account ID is
   under **Workers & Pages**, **Account Details**. One token per account, so a leaked token reaches one theatre.
2. In GitHub, the kino-enhanced repository: **Settings**, **Environments**, **New environment** `theatre-<id>`
   (for example `theatre-aurora`). Optionally limit it to the `main` branch (Deployment branches) and add yourself
   as a required reviewer if every theatre deploy should wait for a click.
3. In that environment, **Add environment secret** twice: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

Adding a theatre: set up its environment, add its line to `servers.json` (and the bundled lists in the clients), and
push; the push deploys the theatre and the directory. Tokens never go in the repository.

By hand, only in an emergency (the same script the job runs):

```bash
npm run deploy -- aurora Aurora       # uses accounts/aurora.env if present, else the logged-in Wrangler account
npm run smoke -- https://kino-aurora.srie.workers.dev
```

Behind a TLS-inspecting proxy (e.g. Zscaler), Wrangler needs `NODE_USE_SYSTEM_CA=1`. The deploy script sets it for you.

| Theatre | URL |
|---|---|
| Aurora | https://kino-aurora.srie.workers.dev |
| Nova | https://kino-nova.sri-me.workers.dev (own account) |
