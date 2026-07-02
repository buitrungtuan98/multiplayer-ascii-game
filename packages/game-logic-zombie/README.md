# @ascii-game/game-logic-zombie

**Purpose** — Pure `IGameEngine<ZombieGameState, ZombieInput>` implementation of the real-time co-op Zombie Invasion mode. Zombies are steered toward the first hero with the `FlowField` (100×100 grid) from `core-math`; positions are fixed-point integers. The `game-zombie` worker drives it.

**Status** — Implemented, with a documented defect. The engine hardcodes a 500-zombie spawn cap (`src/index.ts`), which disagrees with `maxZombiesCount` in `packages/game-configs/src/index.ts` — review finding [F-20](../../docs/ARCHITECTURE_REVIEW.md). Further nuances: the `SHOOT` input declared in shared-types is ignored by the engine, zombies chase but deal no damage, and `wave`/`score`/`GAME_OVER` never change — the loop is join/move/spawn/chase only. Play starts with the first joined hero. `update` mutates state in place, and the engine instance holds scratch objects (`FlowField`, a pooled `Vector2`), so one engine instance serves one room.

**Public API / Endpoints**

- `ZombieGameEngine` — the only export; implements `initialize`, `validateInput`, `update`, and JSON-based `serializeState`/`deserializeState`.
- State/input types (`ZombieGameState`, `ZombieInput`, `ZombieHero`, `ZombieEntity`) live entirely in `packages/shared-types` (`src/zombie.ts`), not in this package.

**Usage**

```ts
import { ZombieGameEngine } from "@ascii-game/game-logic-zombie";

const engine = new ZombieGameEngine();
let state = engine.initialize({ roomId: "r1", gameId: "zombie-invasion", maxPlayers: 4, seed: 42 });
state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
state = engine.update(state, [{ type: "MOVE", playerId: "p1", dirX: 1, dirY: 0 }], 1);
```

**Scripts**

- `lint` — `eslint src/`
- No tests yet (ROADMAP P0.3, golden-master determinism tests planned).

**Links**

- [Root README](../../README.md) · [ARCHITECTURE.md §6 Game engines](../../ARCHITECTURE.md)
- Worker app: [`apps/game-servers/game-zombie`](../../apps/game-servers/game-zombie)
- Types: [`packages/shared-types`](../shared-types) · Tick rate / caps / spawn interval: [`packages/game-configs/src/index.ts`](../game-configs/src/index.ts) (canonical, modulo F-20 above)
