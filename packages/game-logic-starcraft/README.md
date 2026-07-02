# @ascii-game/game-logic-starcraft

**Purpose** — Pure `IGameEngine<ScGameState, ScInput>` implementation of the StarCraft-style RTS mode. Joining spawns a Base, Marines, and a Mutalisk; units move on a fixed-point grid with simple 8-direction stepping, air units (`MUTALISK`) at a higher speed than ground units. The `game-rts-sc` worker drives it.

**Status** — Implemented. Nuance: join, entity spawning, ownership-checked movement, and per-tick movement resolution work; there is no combat (`ATTACK` state is never entered), no mineral income (player `minerals` never change), and `GAME_OVER` is never reached — `ScInput` itself only defines `JOIN` and `MOVE_ENTITY`. A seeded `PRNG` is constructed in `initialize` but not yet consulted, so the current simulation is input-deterministic only. Play starts with the first joined player. `update` mutates state in place.

**Public API / Endpoints**

- `ScGameEngine` — the only export; implements `initialize`, `validateInput`, `update`, and JSON-based `serializeState`/`deserializeState`.
- State/input types (`ScGameState`, `ScInput`, `ScEntity`) live entirely in `packages/shared-types` (`src/starcraft.ts`), not in this package.

**Usage**

```ts
import { ScGameEngine } from "@ascii-game/game-logic-starcraft";

const engine = new ScGameEngine();
let state = engine.initialize({ roomId: "r1", gameId: "starcraft-1", maxPlayers: 4, seed: 42 });
state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
state = engine.update(state, [{ type: "MOVE_ENTITY", playerId: "p1", entityId: "marine_p1_0", targetX: 9000, targetY: 9000 }], 1);
```

**Scripts**

- `lint` — `eslint src/`
- No tests yet (ROADMAP P0.3, golden-master determinism tests planned).

**Links**

- [Root README](../../README.md) · [ARCHITECTURE.md §6 Game engines](../../ARCHITECTURE.md)
- Worker app: [`apps/game-servers/game-rts-sc`](../../apps/game-servers/game-rts-sc)
- Types: [`packages/shared-types`](../shared-types) · Tick rate / balance values: [`packages/game-configs/src/index.ts`](../game-configs/src/index.ts) (canonical)
