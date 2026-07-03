# game-lobby

**Purpose** — Bun HTTP + WebSocket service that creates game rooms, issues **HMAC guest tokens** (the only source of player identity — F-11 fixed), lists public rooms, and pushes room-list updates to connected lobby clients. Room metadata lives in Redis (`room:<id>:metadata` + the `rooms:index:<gameId>` set); updates fan out over the `lobby_updates` pub/sub channel. Gameplay traffic is handled by the generic workers (`apps/game-server`), not here.

**Status** — **Implemented.** Requests are validated against `ManifestRegistry` (game ids, bot difficulties vs `botSupport.profiles`); worker URLs derive from the canonical `Topology` (F-15 fixed); room listing uses the per-game index set, not a `keys()` scan (F-17 fixed); CORS is an env-driven allowlist (F-12 fixed).

**Public API / Endpoints**

- `POST /api/create-room` — body `CreateRoomPayload` (`gameId`, `hostName`, `visibility`, `bots?`); returns `{ roomId, gameId, wsUrl, token, playerId }`.
- `POST /api/join-room` — body `{ roomId, username }`; returns the same credential shape for guests.
- `GET /api/rooms/:code` — public room view (no seed, no host id).
- `GET /api/rooms?gameId=` — public rooms still in LOBBY for that game.
- `WS /ws-lobby?gameId=` — sends `INITIAL_ROOMS` on connect, `ROOMS_UPDATED` on changes.
- `GET /healthz`.

Listens on `PORT` (default from `Topology`); see the [service table](../../README.md#services-and-ports). Env: `REDIS_URL`, `GUEST_TOKEN_SECRET` (required in production), `PUBLIC_ORIGIN` (production `wsUrl`s), `CORS_ORIGINS`.

**Usage**

```sh
bun run dev   # from apps/game-lobby
```

**Scripts**

- `dev` — `bun --watch src/index.ts`
- `start` — `bun run src/index.ts`
- `lint` · `typecheck`

**Links** — [root README](../../README.md) · [ARCHITECTURE.md](../../ARCHITECTURE.md) · [server-runtime](../../packages/server-runtime/README.md) (token + store implementations) · `@ascii-game/shared-types` · `@ascii-game/game-configs`
