// node --test directory/worker.test.mjs
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { handleGet, resolveName } from "./worker.js";

const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));

const release = {
  tag_name: "v0.1.0",
  published_at: "2026-12-08T09:00:33Z",
  assets: [
    { name: "Kino-0.1.0-arm64-v8a.apk", size: 29685277 },
    { name: "SHA256SUMS.txt", size: 357 },
    { name: "../evil", size: 1 },
  ],
};

function fakeGitHub(calls) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith("https://api.github.com/")) return Response.json(release);
    if (String(url).endsWith("/missing.apk")) return new Response("Not Found", { status: 404 });
    const partial = init.headers?.range;
    return new Response("APKDATA", {
      status: partial ? 206 : 200,
      headers: { "content-length": "7", etag: '"x"', ...(partial ? { "content-range": "bytes 0-6/7" } : {}) },
    });
  };
}

const get = (path, init) => handleGet(new Request(`https://kino.sriharan.me${path}`, init));

test("latest.json lists the release's files with kino.sriharan.me URLs", async () => {
  globalThis.fetch = fakeGitHub([]);
  const res = await get("/get/android/latest.json");
  assert.equal(res.status, 200);
  const info = await res.json();
  assert.equal(info.version, "0.1.0");
  assert.deepEqual(info.assets.map((a) => a.url), ["/get/android/v0.1.0/Kino-0.1.0-arm64-v8a.apk", "/get/android/v0.1.0/SHA256SUMS.txt"]);
});

test("latest redirects to the versioned file on this site, with or without the version in the name", async () => {
  globalThis.fetch = fakeGitHub([]);
  for (const name of ["Kino-arm64-v8a.apk", "Kino-0.1.0-arm64-v8a.apk"]) {
    const res = await get(`/get/android/latest/${name}`);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/get/android/v0.1.0/Kino-0.1.0-arm64-v8a.apk");
  }
  assert.equal((await get("/get/android/latest/Kino-x86.apk")).status, 404);
});

test("a versioned file is streamed from GitHub as a download, resumable", async () => {
  const calls = [];
  globalThis.fetch = fakeGitHub(calls);
  const res = await get("/get/android/v0.1.0/Kino-0.1.0-arm64-v8a.apk", { headers: { range: "bytes=0-" } });
  assert.equal(res.status, 206);
  assert.equal(calls[0].url, "https://github.com/Sriharan-S/kino-enhanced-android/releases/download/v0.1.0/Kino-0.1.0-arm64-v8a.apk");
  assert.equal(calls[0].init.headers.range, "bytes=0-");
  assert.equal(res.headers.get("content-type"), "application/vnd.android.package-archive");
  assert.equal(res.headers.get("content-disposition"), 'attachment; filename="Kino-0.1.0-arm64-v8a.apk"');
  assert.equal(res.headers.get("content-range"), "bytes 0-6/7");
  assert.equal(await res.text(), "APKDATA");
});

test("only Kino's apps, tags and plain file names", async () => {
  const calls = [];
  globalThis.fetch = fakeGitHub(calls);
  for (const path of [
    "/get/other/v1.0.0/a.exe",
    "/get/windows/main/Kino-Setup-x64.exe",
    "/get/windows/v1.0.0/..%2Fsecrets",
    "/get/windows/v1.0.0/.hidden",
    "/get/windows/v1.0.0/a/b",
    "/get/android/v0.1.0/missing.apk",
  ]) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.ok(calls.every((c) => c.url.includes("/missing.apk")), "nothing else reached GitHub");
  assert.equal((await get("/get/windows/latest.json", { method: "POST" })).status, 405);
});

test("resolveName puts the version in", () => {
  const info = { version: "0.2.0", assets: [{ name: "Kino-0.2.0-x86.apk" }, { name: "Kino-Setup-x64.exe" }] };
  assert.equal(resolveName(info, "Kino-x86.apk"), "Kino-0.2.0-x86.apk");
  assert.equal(resolveName(info, "Kino-Setup-x64.exe"), "Kino-Setup-x64.exe");
  assert.equal(resolveName(info, "Kino-Setup-arm64.exe"), null);
});
