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

Everything runs on the Workers **free plan** (SQLite-backed Durable Objects).

## Develop

```bash
npm install
npm run dev        # local theatre on http://127.0.0.1:8787 (no Cloudflare account needed)
npm test           # unit tests
npm run typecheck
npm run smoke      # end-to-end checks against the running dev server
```

## Deploy a theatre

Each Cloudflare account hosts one theatre, which spreads the free-tier limits. Theatres are named after the sky
(Aurora, Nova, Orion, Lyra, Vega, Polaris…). Each has a unique id and name, and its Worker is `kino-<id>`.

**Theatres are deployed by GitHub Actions, not by hand.** The `deploy` job in `.github/workflows/ci.yml` runs after
every check passes, on a push to `main` that changes `theatre/` or `protocol/` (or a manual run of CI). It deploys
the theatres listed in [`../directory/public/servers.json`](../directory/public/servers.json), in that order and one
at a time, and smoke-tests each one live; a failure stops the rest, so the first (Aurora) is the canary.

Each theatre's Cloudflare account is a GitHub **environment** named `theatre-<id>` holding two secrets. Setting one up:

1. In that Cloudflare account: **My Profile** (or **Manage account**), **API Tokens**, **Create Token**, the **Edit
   Cloudflare Workers** template; under Account Resources choose only this account (Zone Resources: none needed,
   theatres are on workers.dev). Copy the token. The account ID is on the account's Workers & Pages overview.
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
