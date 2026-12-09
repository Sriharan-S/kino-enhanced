// Free-tier budget probe (C-1.9): how long a screen's Durable Object is busy per message, measured from outside.
// Usage: node scripts/budget.mjs [baseUrl] [--viewers=10] [--rounds=30]   (default: a local `wrangler dev` on 8787)
//
// Durable Object duration is billed as wall time while the object handles an event (hibernated or idle time is free),
// so the time from sending a message to the last viewer receiving the theatre's answer is an upper bound on the
// object's busy time for that message (it includes the network both ways). Message counts per screen-hour come from
// test/budget.test.ts; RUNBOOK.md combines the two.
import { createHmac, randomBytes } from "node:crypto";

const args = process.argv.slice(2);
const BASE = args.find((a) => !a.startsWith("--")) ?? "http://127.0.0.1:8787";
const opt = (name, dflt) => Number(args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? dflt);
const VIEWERS = opt("viewers", 10);
const ROUNDS = opt("rounds", 30);
const WS_BASE = BASE.replace(/^http/, "ws");

const token = (secret, screenId) => createHmac("sha256", secret).update(screenId).digest("hex");
const now = () => performance.now();

function connect(code) {
  const ws = new WebSocket(`${WS_BASE}/screens/${code}/ws`);
  const waiters = [];
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(e.data);
    for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].test(msg)) waiters.splice(i, 1)[0].resolve(msg);
  });
  const opened = new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
  return {
    opened,
    send: (type, data = {}) => ws.send(JSON.stringify({ type, data })),
    next: (test, timeoutMs = 5000) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("timeout")), timeoutMs);
        waiters.push({ test, resolve: (m) => (clearTimeout(t), resolve(m)) });
      }),
    close: () => ws.close(),
  };
}

const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, median: q(0.5), p95: q(0.95) };
};
const ms = (x) => `${x.toFixed(1)} ms`;

const created = await fetch(`${BASE}/screens`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: "Budget probe", visibility: "public", maxViewers: Math.max(2, VIEWERS) }),
}).then((r) => r.json());
const { code, screenId, claim } = created;

const clients = [];
const joins = [];
for (let i = 0; i < VIEWERS; i++) {
  const c = connect(code);
  await c.opened;
  const t0 = now();
  c.send("hello", { protocol: 1, token: token(randomBytes(32), screenId), name: `V${i}`, device: "web", ...(i === 0 ? { claim } : {}) });
  await c.next((m) => m.type === "welcome");
  joins.push(now() - t0);
  clients.push(c);
}
const [host] = clients;
// Let the join broadcasts settle.
await new Promise((r) => setTimeout(r, 300));

const pings = [];
const chats = [];
const statuses = [];
for (let r = 0; r < ROUNDS; r++) {
  // ping -> pong: one message in, one out (no storage).
  const c = clients[r % clients.length];
  let t0 = now();
  c.send("ping", { t0 });
  await c.next((m) => m.type === "pong");
  pings.push(now() - t0);

  // chat.send -> everyone has the chat message: a storage write and a broadcast to every viewer.
  t0 = now();
  c.send("chat.send", { text: `round ${r}` });
  await Promise.all(clients.map((x) => x.next((m) => m.type === "chat" && m.data.text === `round ${r}`)));
  chats.push(now() - t0);
  await new Promise((res) => setTimeout(res, 1100)); // chat allows 5 per 5 s

  // status -> everyone has the viewer list: no storage, a broadcast.
  t0 = now();
  const value = Math.floor(r / clients.length) % 2 ? "sync" : "catching"; // a change each time, or nothing is sent
  c.send("status", { value });
  await Promise.all(
    clients.map((x) =>
      x.next((m) => m.type === "viewers" && m.data.some((v) => v.name === `V${r % clients.length}` && v.status === value)),
    ),
  );
  statuses.push(now() - t0);
}

host.send("screen.close");
await new Promise((r) => setTimeout(r, 300));
for (const c of clients) c.close();

console.log(`Theatre ${BASE}, ${VIEWERS} viewers, ${ROUNDS} rounds (send -> last viewer received):`);
for (const [name, xs] of [
  ["join (hello -> welcome)", joins],
  ["ping -> pong", pings],
  ["chat.send -> chat to all", chats],
  ["status -> viewers to all", statuses],
]) {
  const s = stats(xs);
  console.log(`  ${name.padEnd(28)} median ${ms(s.median).padStart(9)}   p95 ${ms(s.p95).padStart(9)}   (n=${s.n})`);
}
