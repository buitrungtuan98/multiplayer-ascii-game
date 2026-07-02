# game-server-rts-sc

**Purpose** — Bun worker for the ASCII StarCraft RTS. It runs a 15 Hz lockstep loop (`setInterval`, 66.6 ms) that batches validated inputs, advances `@ascii-game/game-logic-starcraft`, broadcasts `STATE_SYNC`, and snapshots state to Redis every 15 ticks via `@ascii-game/core-socket`.

**Status** — **Implemented.** WS lifecycle and `/metrics` work (F-01 fixed); JOIN is applied synchronously on connect so rooms actually start (F-27 fixed); leavers and their entities are removed and empty rooms garbage-collected (F-34 fixed); the dead `consensus.ts` was deleted (F-06). Redis snapshots are still write-only (F-09 — resolved as per-game persistence policy in [FOUNDATION.md §4.6](../../../docs/FOUNDATION.md)).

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
