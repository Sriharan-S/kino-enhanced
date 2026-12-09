# Release test checklist (theatre)

The manual part of a theatre change (C-21.6): what CI's tests and its deploy don't decide for you. A push to `main`
that changes `theatre/` or `protocol/` (Markdown aside) deploys every theatre in `../directory/public/servers.json`,
in order, the first as the canary ([RUNBOOK.md](RUNBOOK.md) §3). Go through this before merging such a change and
after it deploys, then add a row to the record at the end. How-tos (logs, rollback, draining, quota) are in the
[runbook](RUNBOOK.md).

Never paste a token, account id or e-mail address into a file, a commit or a log.

## 1. Before merging

- [ ] CI is green: typecheck, format, unit and contract tests, the smoke test against `wrangler dev`, the protocol
      examples.
- [ ] The change is additive: new optional fields, new message types, or a new entry in `features` with its row in
      `../protocol/README.md`. `protocol` and `minProtocol` in `/info` are unchanged (raising `minProtocol` sends
      every older client `update_required`: only with a release plan for every platform).
- [ ] The deploy window is safe: a new Worker can meet a Durable Object on the old code and the other way round
      (`routeCode()` in `src/index.ts`, `normalise()` in `src/screen.ts`).
- [ ] No new `migrations` tag in `wrangler.jsonc`, or a plan written down: Cloudflare can't roll back across one
      (RUNBOOK §4).
- [ ] The wiki spec and the `Reference-*` pages describe the new behaviour.

## 2. Released clients still work

Run each released client's live tests at its release tag against a local `wrangler dev` of the change (the client
CIs test their `main` against this repo's `main`, so they only see the change after it is merged):

- [ ] Windows (`git checkout v<released>`):
      `KINO_LIVE_THEATRE=http://127.0.0.1:8787 dotnet test tests/Kino.Core.Tests --filter "FullyQualifiedName~LiveTheatreTests"`
- [ ] Android (`git checkout v<released>`): `KINO_LIVE_THEATRE=http://127.0.0.1:8787 ./gradlew :core:test`
- [ ] Web (production is `main`): `KINO_THEATRE=http://127.0.0.1:8787 npx vitest run test/live.test.ts`
- [ ] Each client's contract tests pass against the changed examples (`KINO_PROTOCOL_DIR=<this repo>/protocol`, the
      same commands without the live filter).

## 3. Deploy

- [ ] Push (or merge) to `main`; in Actions, CI's deploy jobs run one theatre at a time; each waits until
      `/info.deployedAt` shows the new deploy, then passes the smoke test against that live theatre.
- [ ] If the canary fails, the rest don't deploy: roll the canary back (§5) or fix forward.

## 4. After the deploy

- [ ] `/info` on every theatre (RUNBOOK §1): `status` is `ok`, `deployedAt` is this deploy, `protocol`,
      `minProtocol` and `features` as expected.
- [ ] Logs of the canary for 10 minutes (RUNBOOK §2): no `worker.error` or `screen.error` beyond the deploy window's
      "Durable Object reset" burst.
- [ ] A real screen on the canary for a few minutes with the released clients: Windows, Android and the web
      (<https://app.kino.sriharan.me>). Create, join by link, play, seek, pause, chat, share a subtitle file, leave.
- [ ] The clients' lobbies list every theatre as usable (no "needs a newer version of Kino").

## 5. Rollback ready

- [ ] The last good version id of each theatre is known (`npx wrangler deployments list --name kino-<id>`), and that
      account's credentials are at hand (RUNBOOK §4).
- [ ] If it goes wrong: roll back (`npx wrangler rollback <version-id> --name kino-<id>`), check `/info` and the smoke
      test, then **revert the commit on `main`**, or the next push deploys it again. A theatre misbehaving under load
      can be drained instead (`THEATRE_STATUS`, RUNBOOK §6).

## Record

| Date | Commit | Theatres | `deployedAt` | Released clients checked | Result | Notes |
|---|---|---|---|---|---|---|
| | | | | | | |
