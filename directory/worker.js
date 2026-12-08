// The kino-directory Worker's script. It runs only for /get/* (`run_worker_first` in wrangler.jsonc); everything else
// (the site, servers.json, /join, /yt) is served from static assets without it.
//
// /get/ serves Kino's release files from kino.sriharan.me. They live on GitHub Releases, but visitors download them
// from this address:
//   /get/<app>/latest/<file>      → 302 to the latest stable release's copy (/get/<app>/<tag>/<file>). Android's
//                                   versioned names can be asked without the version: Kino-arm64-v8a.apk.
//   /get/<app>/<tag>/<file>       → the file, streamed from GitHub (resumable: Range is passed through).
//   /get/<app>/latest.json        → { version, tag, published, notes, assets: [{ name, size, url }] } for the download page.
// <app> is windows, android or linux.

export const APPS = {
  windows: "Sriharan-S/kino-enhanced-windows",
  android: "Sriharan-S/kino-enhanced-android",
  linux: "Sriharan-S/kino-enhanced-linux",
};

const TAG = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const TYPES = {
  ".apk": "application/vnd.android.package-archive",
  ".exe": "application/vnd.microsoft.portable-executable",
  ".zip": "application/zip",
  ".txt": "text/plain; charset=utf-8",
  ".appimage": "application/octet-stream",
  ".deb": "application/vnd.debian.binary-package",
};
const UA = "kino-directory (+https://kino.sriharan.me)";

const text = (body, status, headers = {}) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...headers } });

/** The latest stable release: from GitHub's API, cached for 10 minutes; null if there is none or GitHub fails. */
export async function latestRelease(app, cache, waiter) {
  const repo = APPS[app];
  const key = new Request(`https://kino.sriharan.me/get/${app}/latest.json?cache`);
  const hit = cache && (await cache.match(key));
  if (hit) return hit.json();
  let rel;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { accept: "application/vnd.github+json", "user-agent": UA },
    });
    if (!res.ok) return null;
    rel = await res.json();
  } catch {
    return null;
  }
  if (!rel || typeof rel.tag_name !== "string" || !TAG.test(rel.tag_name)) return null;
  const info = {
    version: rel.tag_name.slice(1),
    tag: rel.tag_name,
    published: typeof rel.published_at === "string" ? rel.published_at : null,
    notes: `https://github.com/${repo}/releases/tag/${rel.tag_name}`,
    assets: (Array.isArray(rel.assets) ? rel.assets : [])
      .filter((a) => a && typeof a.name === "string" && FILE.test(a.name))
      .map((a) => ({ name: a.name, size: typeof a.size === "number" ? a.size : null, url: `/get/${app}/${rel.tag_name}/${a.name}` })),
  };
  if (cache) {
    const put = cache.put(key, new Response(JSON.stringify(info), { headers: { "content-type": "application/json", "cache-control": "max-age=600" } }));
    if (waiter) waiter.waitUntil(put);
    else await put;
  }
  return info;
}

/** A file name in the latest release: as asked, or with the version put in (Kino-arm64-v8a.apk → Kino-0.1.0-arm64-v8a.apk). */
export function resolveName(info, name) {
  const names = new Set(info.assets.map((a) => a.name));
  if (names.has(name)) return name;
  const versioned = name.replace(/^Kino-/, `Kino-${info.version}-`);
  return names.has(versioned) ? versioned : null;
}

export async function handleGet(request, cache, waiter) {
  if (request.method !== "GET" && request.method !== "HEAD") return text("Method not allowed", 405, { allow: "GET, HEAD" });
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean); // ["get", app, tag | "latest" | "latest.json", file?]
  const app = parts[1];
  if (!Object.hasOwn(APPS, app) || parts.length < 3 || parts.length > 4) return text("Not found", 404);

  if (parts.length === 3) {
    if (parts[2] !== "latest.json") return text("Not found", 404);
    const info = await latestRelease(app, cache, waiter);
    if (!info) return text("No release yet", 404);
    return new Response(JSON.stringify(info), {
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300", "access-control-allow-origin": "*" },
    });
  }

  const [, , tag, name] = parts;
  if (!FILE.test(name)) return text("Not found", 404);
  if (tag === "latest") {
    const info = await latestRelease(app, cache, waiter);
    const file = info && resolveName(info, name);
    if (!file) return text("Not found", 404);
    return new Response(null, { status: 302, headers: { location: `/get/${app}/${info.tag}/${file}`, "cache-control": "public, max-age=300" } });
  }
  if (!TAG.test(tag)) return text("Not found", 404);

  // Stream the file from GitHub (which redirects to its storage); nothing is kept here.
  const headers = { "user-agent": UA };
  const range = request.headers.get("range");
  if (range) headers.range = range;
  let upstream;
  try {
    upstream = await fetch(`https://github.com/${APPS[app]}/releases/download/${tag}/${name}`, { method: request.method, headers, redirect: "follow" });
  } catch {
    return text("The download didn't start. Try again in a moment.", 502);
  }
  if (upstream.status === 404) return text("Not found", 404);
  if (!upstream.ok) return text("The download didn't start. Try again in a moment.", 502);
  const out = new Headers({
    "content-type": TYPES[(name.match(/\.[^.]+$/)?.[0] ?? "").toLowerCase()] ?? "application/octet-stream",
    "content-disposition": `attachment; filename="${name}"`,
    "cache-control": "public, max-age=86400",
    "x-content-type-options": "nosniff",
  });
  for (const h of ["content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  if (!out.has("accept-ranges")) out.set("accept-ranges", "bytes");
  return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers: out });
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === "/get" || pathname.startsWith("/get/")) return handleGet(request, caches.default, ctx);
    return env.ASSETS.fetch(request);
  },
};
