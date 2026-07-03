# @ascii-game/shared-types

**Purpose** — Single source of truth for every type that crosses the network or a package boundary (standards §4): room/lobby metadata, the `GameManifest` contract, engine-facing types (`Seat`, `BaseGameState`, `SysInput`, `Entity`, `IBotController`), the WS protocol envelope, and per-game state/input types. `zod` is its single permitted runtime dependency (standards §13.1) — input schemas are colocated with the types they validate.

**Status** — Implemented.

**Public API / Endpoints**

- Root export: `PlayerMetadata`, `RoomMetadata`, `RoomVisibility`, `RoomStatus`, `CreateRoomPayload`, `RoomCredentials`, plus everything from `manifest` (`GameManifest`, `GameConfig`, `RoomInitConfig`, `BotDifficultyProfile`), `engine` (`Seat`, `BaseGameState`, `SysInput`, `Entity`, `IBotController`), and `protocol` (`ClientFrame`, `ServerFrame`).
- **Subpath exports** per game: `@ascii-game/shared-types/games/<gameId>` (state/input types) and `@ascii-game/shared-types/schemas/<gameId>` (zod input schema).

**Usage**

```ts
import type { GameManifest, ServerFrame } from "@ascii-game/shared-types";
import type { ZombieState, ZombieInput } from "@ascii-game/shared-types/games/zombie-invasion";
import { zombieInputSchema } from "@ascii-game/shared-types/schemas/zombie-invasion";
```

**Scripts** — `lint` · `typecheck`. (Pure type/schema package; behavior is tested where it's consumed — engines and the runtime pipeline.)

**Links**

- Root [README](../../README.md) · [ARCHITECTURE.md](../../ARCHITECTURE.md) §5 (wire protocol)
- Related: [`game-engine-sdk`](../game-engine-sdk/README.md) · [`server-runtime`](../server-runtime/README.md) · [`game-configs`](../game-configs/README.md) · `packages/games/*`
