# game-server-zombie

**Purpose** — Bun worker for the co-op Zombie Invasion game. It runs a 30 Hz lockstep loop (`setInterval`, 33.3 ms) that batches validated inputs, advances `@ascii-game/game-logic-zombie`, broadcasts `STATE_SYNC`, and snapshots state to Redis every 30 ticks via `@ascii-game/core-socket`.

**Status** — **Implemented.** WS lifecycle and `/metrics` work (F-01 fixed); JOIN is applied synchronously on connect so rooms actually start (F-27 fixed); rate limiting uses a wall-clock 1-second window (F-14/F-35 fixed); leavers are removed from state and empty rooms garbage-collected (F-34 fixed). Redis snapshots are still write-only (F-09 — resolved as per-game persistence policy in [FOUNDATION.md §4.6](../../../docs/FOUNDATION.md)); combat/waves are ROADMAP 2b.

**Public API / Endpoints**

- `WS /ws-connect?room=&player=` — join a room; server broadcasts `STATE_SYNC` per tick.
- `GET /metrics` — Prometheus text format (currently broken, F-01).

Listens on port from `WORKER_PORT` env; see the [service table](../../../README.md#services-and-ports). Requires `REDIS_URL`.

**Usage**

```sh
bun run dev   # from apps/game-servers/game-zombie
```

**Scripts**

- `dev` — `bun --watch src/index.ts`

**Links** — [root README](../../../README.md) · [ARCHITECTURE.md](../../../ARCHITECTURE.md) · [review findings](../../../docs/ARCHITECTURE_REVIEW.md) · `@ascii-game/core-socket` · `@ascii-game/game-logic-zombie`
