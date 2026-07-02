# game-server-rts-sc

**Purpose** — Bun worker for the ASCII StarCraft RTS. It runs a 15 Hz lockstep loop (`setInterval`, 66.6 ms) that batches validated inputs, advances `@ascii-game/game-logic-starcraft`, broadcasts `STATE_SYNC`, and snapshots state to Redis every 15 ticks via `@ascii-game/core-socket`.

**Status** — **Broken.** The worker references `PrometheusExporter` without importing it (defined in `src/telemetry.ts`, never imported), so every WS open/close and `/metrics` request throws `ReferenceError` ([review F-01](../../../docs/ARCHITECTURE_REVIEW.md); fix tracked as ROADMAP P0.1). Also: `src/consensus.ts` is dead, unwired code ([F-06](../../../docs/ARCHITECTURE_REVIEW.md)) and Redis snapshots are never reloaded after a restart ([F-09](../../../docs/ARCHITECTURE_REVIEW.md)).

**Public API / Endpoints**

- `WS /ws-connect?room=&player=` — join a room; server broadcasts `STATE_SYNC` per tick.
- `GET /metrics` — Prometheus text format (currently broken, F-01).

Listens on port from `WORKER_PORT` env; see the [service table](../../../README.md#services-and-ports). Requires `REDIS_URL`.

**Usage**

```sh
bun run dev   # from apps/game-servers/game-rts-sc
```

**Scripts**

- `dev` — `bun --watch src/index.ts`

**Links** — [root README](../../../README.md) · [ARCHITECTURE.md](../../../ARCHITECTURE.md) · [review findings](../../../docs/ARCHITECTURE_REVIEW.md) · `@ascii-game/core-socket` · `@ascii-game/game-logic-starcraft`
