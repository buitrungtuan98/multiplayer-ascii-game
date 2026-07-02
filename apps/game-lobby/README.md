# game-lobby

**Purpose** — Bun HTTP + WebSocket service that creates game rooms, lists public rooms, and pushes room-list updates to connected lobby clients. Room metadata lives in Redis (`room:<code>:metadata`); updates fan out over the `lobby_updates` pub/sub channel. Gameplay traffic is handled by the workers under `apps/game-servers/`, not here.

**Status** — **Partial.** Create/list/join works, but worker routing is a hardcoded `gameId`→port map ([review F-15](../../docs/ARCHITECTURE_REVIEW.md)), room listing uses a `redis.keys()` full scan ([F-17](../../docs/ARCHITECTURE_REVIEW.md)), CORS is wildcard `*` ([F-12](../../docs/ARCHITECTURE_REVIEW.md)), and there is no authentication ([F-11](../../docs/ARCHITECTURE_REVIEW.md)).

**Public API / Endpoints**

- `POST /api/create-room` — body `CreateRoomPayload` (`gameId`, `hostName`, `visibility`); returns `{ roomId, workerPort, hostId }`.
- `GET /api/rooms?gameId=` — public rooms in `WAITING` status for that game.
- `WS /ws-lobby?gameId=` — sends `INITIAL_ROOMS` on connect, `ROOMS_UPDATED` on changes.

Listens on port from `PORT` env; see the [service table](../../README.md#services-and-ports). Requires `REDIS_URL`.

**Usage**

```sh
bun run dev   # from apps/game-lobby
```

**Scripts**

- `dev` — `bun --watch src/index.ts`
- `start` — `bun run src/index.ts`

**Links** — [root README](../../README.md) · [ARCHITECTURE.md](../../ARCHITECTURE.md) · [review findings](../../docs/ARCHITECTURE_REVIEW.md) · `@ascii-game/shared-types` · `@ascii-game/game-configs`
