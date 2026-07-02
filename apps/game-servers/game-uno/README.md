# game-server-uno

**Purpose** — Bun worker for the turn-based ASCII Uno game. It delegates connection lifecycle to `@ascii-game/core-socket` and game rules to `@ascii-game/game-logic-uno`. There is no tick loop: state is updated per incoming message and re-broadcast; on first connect to a room it reloads state from Redis if a snapshot exists.

**Status** — **Implemented.** WS lifecycle, `/metrics`, and Redis snapshot reload work (F-01 fixed); rooms sync their live player count and are garbage-collected when the last socket leaves (F-34 fixed). Engine-level Uno rules remain partial ([F-36](../../../docs/ARCHITECTURE_REVIEW.md); completion is ROADMAP 2a).

**Public API / Endpoints**

- `WS /ws-connect?room=&player=` — join a room; server broadcasts `STATE_UPDATE` messages.
- `GET /metrics` — Prometheus text format (currently broken, F-01).

Listens on port from `WORKER_PORT` env; see the [service table](../../../README.md#services-and-ports). Requires `REDIS_URL`.

**Usage**

```sh
bun run dev   # from apps/game-servers/game-uno
```

**Scripts**

- `dev` — `bun --watch src/index.ts`

**Links** — [root README](../../../README.md) · [ARCHITECTURE.md](../../../ARCHITECTURE.md) · [review findings](../../../docs/ARCHITECTURE_REVIEW.md) · `@ascii-game/core-socket` · `@ascii-game/game-logic-uno`
