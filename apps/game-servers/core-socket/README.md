# @ascii-game/core-socket

**Purpose** — Shared library (not a runnable service) used by every game worker under `apps/game-servers/`. It tracks WebSocket connections per room, broadcasts messages to a room, and persists/restores room state via Redis (`room:<id>:state`).

**Status** — **Implemented.** Wired into all four game workers; since Phase 0 it also provides `roomSize`, `syncRoomPlayers` (mirrors the live socket count into room metadata), and `deleteRoomKeys` (room GC on last disconnect — F-34). It does not yet provide the per-connection rate limiting or token verification the security baseline assigns to this layer (see the [review](../../../docs/ARCHITECTURE_REVIEW.md)).

**Public API / Endpoints** — exports from `src/index.ts`:

- `CoreSocketManager` — `handleJoin(ws)`, `handleLeave(ws)`, `broadcastToRoom(roomId, message)`, `pullStateFromRedis(roomId)`, `pushStateToRedis(roomId, state)`.
- `SocketData` — `{ roomId, playerId }` interface attached to each Bun `ServerWebSocket`.

**Usage**

```ts
import { CoreSocketManager, SocketData } from "@ascii-game/core-socket";

const manager = new CoreSocketManager(process.env.REDIS_URL!);
manager.handleJoin(ws); // in Bun's websocket.open
manager.broadcastToRoom(ws.data.roomId, JSON.stringify(payload));
```

**Scripts**

- `lint` — `eslint src/`

**Links** — [root README](../../../README.md) · [ARCHITECTURE.md](../../../ARCHITECTURE.md) · [review findings](../../../docs/ARCHITECTURE_REVIEW.md) · `@ascii-game/shared-types` · `@ascii-game/game-configs`
