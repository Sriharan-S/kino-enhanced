// Runs the anchor sync vectors (C-11.22) against the theatre's own anchor maths, theatre/src/anchor.ts (README.md).
//   node protocol/sync-vectors/theatre.mjs
// Node 24 or later (it loads the TypeScript file directly). The kino CI's protocol job runs it; a missing folder fails.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const anchor = await import(pathToFileURL(resolve(here, "..", "..", "theatre", "src", "anchor.ts")).href);
const dir = join(here, "anchor");
if (!existsSync(dir)) throw new Error(`no anchor vectors in ${dir}`);

const close = (a, b, tol) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= tol;
function same(actual, expected, tol) {
  if (typeof expected === "number") return close(actual, expected, tol);
  if (expected === null || typeof expected !== "object") return actual === expected;
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual ?? {})]);
  return [...keys].every((k) => same(actual?.[k], expected[k], tol));
}

let steps = 0,
  failures = 0;
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
if (files.length === 0) throw new Error(`no anchor vectors in ${dir}`);
for (const f of files) {
  const v = JSON.parse(readFileSync(join(dir, f), "utf8"));
  v.steps.forEach((s, i) => {
    const actual =
      s.do === "expectedAt"
        ? anchor.expectedPosition(s.anchor, s.now)
        : s.do === "startLead"
          ? anchor.startLead(s.maxRttMs)
          : s.do === "play"
            ? anchor.play(s.anchor, s.now, s.lead)
            : s.do === "pause"
              ? anchor.pause(s.anchor, s.now)
              : s.do === "seek"
                ? anchor.seek(s.anchor, s.to, s.now, s.lead)
                : s.do === "load"
                  ? anchor.load(s.anchor, s.itemId, s.now)
                  : (() => {
                      throw new Error(`${v.id} step ${i}: unknown step ${s.do}`);
                    })();
    steps++;
    if (!same(actual, s.expect, v.tolerance)) {
      failures++;
      console.log(`FAIL ${v.id} step ${i} (${s.do}): expected ${JSON.stringify(s.expect)}, got ${JSON.stringify(actual)}`);
    }
  });
}
console.log(`${files.length} anchor vectors, ${steps} steps, ${failures} failed`);
process.exit(failures ? 1 : 0);
