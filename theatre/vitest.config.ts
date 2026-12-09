// Unit tests run in Node. The Durable Object classes import "cloudflare:workers", which only exists in the Workers
// runtime; the tests get a stand-in base class instead and drive the objects through fakes (test/harness.ts).
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The theatre's structured log lines (src/log.ts) are expected in tests; keep the output readable.
    onConsoleLog: (log) => !log.startsWith('{"event":'),
  },
  resolve: {
    alias: { "cloudflare:workers": fileURLToPath(new URL("./test/fakes/cloudflare-workers.ts", import.meta.url)) },
  },
});
