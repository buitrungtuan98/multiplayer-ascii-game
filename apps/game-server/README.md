# game-server

**Purpose** — **The** generic game worker ([FOUNDATION.md §4](../../docs/FOUNDATION.md)): reads `GAME_ID` from env, looks the game up in the static server registry, and starts a `Bun.serve` WebSocket host on the shared `server-runtime`. All four compose worker services run this one app with different `GAME_ID`s (F-28 fixed); adding a game adds a registry line, not a worker.

**Status** — Implemented.

**Public API / Endpoints**

- `WS /ws-connect?room=…&token=…` — gameplay socket; the HMAC guest token (issued by the lobby) is verified **before** the upgrade.
- `GET /healthz` — liveness; `GET /metrics` — Prometheus text.
- Root `GET /` — identifies the game it serves.

Env: `GAME_ID` (required, must be a `ManifestRegistry` key) · `WORKER_PORT` (defaults from `Topology`) · `REDIS_URL` · `GUEST_TOKEN_SECRET` (required in production). Ports: [service table](../../README.md#services-and-ports).

**Usage**

```sh
GAME_ID=zombie-invasion bun run src/index.ts   # from apps/game-server
```

**Scripts** — `dev` (bun --watch) · `start` · `lint` · `typecheck`.

**Links** — [root README](../../README.md) · [ARCHITECTURE.md](../../ARCHITECTURE.md) · [server-runtime](../../packages/server-runtime/README.md) · `src/registry.server.ts` (the gameId → `ServerGameModule` map, extended by `scripts/new-game.ts`).
