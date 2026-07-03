// Bandwidth/latency probe (ROADMAP 2g-a: MEASURE before optimizing).
// Creates one zombie room with bots (real combat load), attaches N passive human
// clients over WS, lets it run, and reports bytes/state-frame/client + tick latency
// from the worker's /metrics. Run against the dev stack or the staging harness:
//
//   bun infra/scripts/load-probe.ts [--clients 4] [--bots 3] [--seconds 30]
//     [--lobby http://localhost:8080] [--metrics http://localhost:8082]
//
// Findings feed docs/ROADMAP.md (the 2g go/no-go table) — keep them honest.

const arg = (name: string, fallback: string): string => {
  const i = Bun.argv.indexOf(`--${name}`);
  return i >= 0 && Bun.argv[i + 1] ? Bun.argv[i + 1] : fallback;
};

const LOBBY = arg("lobby", "http://localhost:8080");
const METRICS = arg("metrics", "http://localhost:8082");
const CLIENTS = parseInt(arg("clients", "4"), 10);
const BOTS = parseInt(arg("bots", "3"), 10);
const SECONDS = parseInt(arg("seconds", "30"), 10);

const res = await fetch(`${LOBBY}/api/create-room`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    gameId: "zombie-invasion", hostName: "probe_host", visibility: "PRIVATE",
    bots: Array.from({ length: BOTS }, () => ({ difficulty: "HARD" })),
  }),
});
if (!res.ok) throw new Error(`create-room failed: ${res.status} ${await res.text()}`);
const host = await res.json() as { roomId: string; wsUrl: string; token: string; playerId: string };
console.log(`room ${host.roomId}: ${CLIENTS} clients, ${BOTS} HARD bots, ${SECONDS}s`);

interface Probe { bytes: number; frames: number; ws: WebSocket }
const probes: Probe[] = [];

async function attach(wsUrl: string, roomId: string, token: string, isHost: boolean): Promise<Probe> {
  const probe: Probe = { bytes: 0, frames: 0, ws: new WebSocket(`${wsUrl}?room=${roomId}&token=${encodeURIComponent(token)}`) };
  probe.ws.onmessage = (ev) => {
    const text = String(ev.data);
    probe.bytes += text.length;
    const frame = JSON.parse(text);
    if (frame.t === "STATE") probe.frames++;
    if (frame.t === "PING") probe.ws.send(JSON.stringify({ t: "PONG" }));
    if (isHost && frame.t === "ROSTER" && frame.phase === "LOBBY" && frame.seats.length >= 1 + BOTS + (CLIENTS - 1)) {
      probe.ws.send(JSON.stringify({ t: "START" }));
    }
  };
  await new Promise<void>((ok, err) => {
    probe.ws.onopen = () => ok();
    probe.ws.onerror = (e) => err(new Error(String(e)));
  });
  return probe;
}

probes.push(await attach(host.wsUrl, host.roomId, host.token, true));
for (let i = 1; i < CLIENTS; i++) {
  const j = await fetch(`${LOBBY}/api/join-room`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ roomId: host.roomId, username: `probe_${i}` }),
  });
  if (!j.ok) throw new Error(`join-room failed: ${j.status}`);
  const creds = await j.json() as { wsUrl: string; token: string };
  probes.push(await attach(creds.wsUrl, host.roomId, creds.token, false));
}

// Everything before PLAYING is roster noise; reset counters once the match runs,
// then sample for the full window.
await new Promise(r => setTimeout(r, 3000));
for (const p of probes) { p.bytes = 0; p.frames = 0; }
const t0 = performance.now();
await new Promise(r => setTimeout(r, SECONDS * 1000));
const elapsed = (performance.now() - t0) / 1000;

let tickLatency = "n/a";
try {
  const m = await (await fetch(`${METRICS}/metrics`)).text();
  tickLatency = /game_tick_latency_ms\S*\s+([\d.]+)/.exec(m)?.[1] ?? "n/a";
} catch { /* worker metrics optional */ }

console.log("\nclient  bytes_total  frames  KB/s     bytes/frame");
let sumBps = 0, sumBpf = 0;
probes.forEach((p, i) => {
  const bps = p.bytes / elapsed;
  const bpf = p.frames > 0 ? p.bytes / p.frames : 0;
  sumBps += bps; sumBpf += bpf;
  console.log(`${String(i).padEnd(7)} ${String(p.bytes).padEnd(12)} ${String(p.frames).padEnd(7)} ${(bps / 1024).toFixed(1).padEnd(8)} ${bpf.toFixed(0)}`);
});
console.log(`\nAVG per client: ${(sumBps / probes.length / 1024).toFixed(1)} KB/s down, ${(sumBpf / probes.length).toFixed(0)} bytes/STATE frame`);
console.log(`room TOTAL egress: ${(sumBps / 1024).toFixed(1)} KB/s (${CLIENTS} clients)`);
console.log(`worker tick latency (last): ${tickLatency} ms`);
for (const p of probes) p.ws.close();
process.exit(0);
