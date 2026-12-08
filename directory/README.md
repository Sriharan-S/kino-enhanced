# Kino site and theatre directory

The Worker `kino-directory` serves, at **https://kino.sriharan.me**:

| Path | What | Source |
|---|---|---|
| `/`, `/404.html`, `/assets/`, icons, `og.png` | The landing page | built from [`../site`](../site) into `public/` (commit the build) |
| `/servers.json` | The list of theatres clients load at startup (spec: [wiki → docs §4.2](https://github.com/Sriharan-S/kino-enhanced/wiki/docs#42-discovery-serversjson)) | `public/servers.json` |
| `/join` | The invite page (`/join#<theatre>/<code>`) | `public/join.html` |
| `/download` | The download page: Windows and Android (`#windows`, `#android`) | `public/download.html` |
| `/get/<app>/latest/<file>` | The newest stable release's file (302 to the versioned path). Android's names can leave the version out: `Kino-arm64-v8a.apk` | `worker.js` |
| `/get/<app>/<tag>/<file>` | A release file, streamed from GitHub Releases (resumable); `<app>` is `windows`, `android` or `linux` | `worker.js` |
| `/get/<app>/latest.json` | The newest release: version, date, release notes link, files with their sizes and `/get/` URLs (cached 10 min) | `worker.js` |
| `/yt` | The page that hosts the YouTube player inside the Windows app | `public/yt.html` |
| `/app`, `/app/…` | Forwarded to the web app, https://app.kino.sriharan.me (the old app lived there) | `public/_redirects` |

The same files stay at https://kino-directory.srie.workers.dev, which released apps have built in; keep `workers_dev`
on. The web app is a separate Worker (`kino-web`, repository kino-enhanced-web) at https://app.kino.sriharan.me.

It is a static-assets Worker (Cloudflare Pages now deploys as Workers static assets). Static asset requests
are free and unlimited, so this costs nothing however many clients start up. Only `/get/*` runs its script
(`worker.js`, `run_worker_first`): downloads count toward Workers' free 100,000 requests a day, and the files pass
through without being stored. Tests: `npm test` (here), also in CI. `public/_headers` adds CORS (for the
future web client) and a 5-minute cache.

## Format

```json
{
  "version": 1,
  "theatres": [
    { "id": "aurora", "name": "Aurora", "url": "https://kino-aurora.srie.workers.dev" }
  ]
}
```

- `id`: unique lowercase slug. It must match the theatre's `THEATRE_ID`.
- `name`: unique display name.
- `url`: HTTPS base URL of the theatre Worker.
- Clients ignore a file with an unknown `version`, and skip entries that are invalid or duplicated. They then fall back
  to their cached copy, and after that to the list bundled in the app.

## Add a theatre

1. Deploy it (see [`../theatre`](../theatre/README.md#deploy-a-theatre)).
2. Add its entry to `public/servers.json`.
3. Push to `main`: Cloudflare deploys it (below).
4. Update the bundled fallback list in each client (Windows: `TheatreDirectory.Bundled`).

## Deploy

Nobody deploys by hand. Cloudflare Workers Builds deploys this Worker on every push to `main` that changes
`directory/` (the landing page counts: its build is committed into `public/`). The first deploy with
`routes` in `wrangler.jsonc` attaches **kino.sriharan.me** as the Worker's custom domain (Cloudflare makes the DNS
record and the certificate; no other record or Worker may hold that name).

Setting it up (once, in the Cloudflare dashboard, the account that holds sriharan.me):

1. **Workers & Pages**, open **kino-directory**, then **Settings**, **Build**, **Connect**; choose GitHub and the
   **kino-enhanced** repository.
2. Build settings:

   | Field | Value |
   | --- | --- |
   | Git branch | `main` |
   | Root directory | `directory` (not `site`: that uploads the site's source files as the Worker) |
   | Build command | empty |
   | Deploy command | `npx wrangler deploy` (the default) |
   | Build watch paths | include `directory/*` |
   | Non-production branch builds | off |
   | API token | let Cloudflare create one |

3. Save, then **Retry build** (or push to `main`). Connecting alone doesn't build: until a build has deployed the
   `routes` line, kino.sriharan.me has no DNS record at all. Check https://kino.sriharan.me/servers.json.
