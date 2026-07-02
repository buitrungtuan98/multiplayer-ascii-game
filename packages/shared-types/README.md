# @ascii-game/shared-types

**Purpose** — Single source of truth for every type that crosses the network or a package boundary: room/lobby metadata, the `IGameEngine` contract, and per-game state/input types (standards §4). It has zero runtime dependencies; all apps and packages import shared types from here instead of redeclaring them.

**Status** — Implemented. Core room/engine/game types are the workspace-wide SSOT. Exception: `ChecksumPayload`, `DesyncWarningPayload`, `ReconnectRequestPayload`, and `CatchupPayload` are defined but no runtime code emits or consumes them yet — Planned (ROADMAP P2.3).

**Public API / Endpoints**

- `GameRoomConfig`, `PlayerMetadata`, `RoomMetadata`, `RoomVisibility`, `RoomStatus` — room and player metadata.
- `CreateRoomPayload`, `CreateRoomResponse` — lobby room-creation contract.
- `IGameEngine<TState, TInput>` — the interface every `game-logic-*` engine implements.
- Per-game state/input types re-exported from `src/uno.ts`, `src/zombie.ts`, `src/aoe.ts`, `src/starcraft.ts` (e.g. `UnoGameState`, `ZombieInput`, `AoeEntity`, `ScGameState`).
- Desync/reconnect payload types (`ChecksumPayload`, `DesyncWarningPayload`, `ReconnectRequestPayload`, `CatchupPayload`) — declared only, not yet wired (Planned, ROADMAP P2.3).

**Usage**

```ts
import type { IGameEngine, ZombieGameState, ZombieInput } from "@ascii-game/shared-types";

class ZombieEngine implements IGameEngine<ZombieGameState, ZombieInput> { /* ... */ }
```

**Scripts**

- `lint` — run ESLint over `src/`.
- No tests yet (ROADMAP P0.3).

**Links**

- Root [README](../../README.md) · [Services and ports](../../README.md#services-and-ports)
- [ARCHITECTURE.md](../../ARCHITECTURE.md) §Protocol — WS message types reference this package
- Related: [`core-math`](../core-math/README.md) · [`game-configs`](../game-configs/README.md) · `game-logic-*` packages
