# @ascii-game/game-logic-aoe

**Purpose** — Pure `IGameEngine<AoeGameState, AoeInput>` implementation of the Age of Empires-style RTS mode. `initialize` scatters tree entities with the seeded `PRNG`; joining spawns a Town Center plus villagers, and units move on a fixed-point grid with simple 8-direction stepping. The `game-rts-aoe` worker drives it.

**Status** — Implemented. Nuance: join, entity spawning, ownership-checked movement (`validateInput` rejects moving another player's entity), and per-tick movement resolution work; the `ATTACK_ENTITY` input declared in shared-types is ignored by `update`, and resource gathering (`GATHER` state, tree `resources`, player `wood`/`food`) is not simulated — stockpiles never change and `GAME_OVER` is never reached. Play starts with the first joined player. `update` mutates state in place.

**Public API / Endpoints**

- `AoeGameEngine` — the only export; implements `initialize`, `validateInput`, `update`, and JSON-based `serializeState`/`deserializeState`.
- State/input types (`AoeGameState`, `AoeInput`, `AoeEntity`) live entirely in `packages/shared-types` (`src/aoe.ts`), not in this package.

**Usage**

```ts
import { AoeGameEngine } from "@ascii-game/game-logic-aoe";

const engine = new AoeGameEngine();
let state = engine.initialize({ roomId: "r1", gameId: "aoe-1", maxPlayers: 4, seed: 42 });
state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
state = engine.update(state, [{ type: "MOVE_ENTITY", playerId: "p1", entityId: "v_p1_0", targetX: 9000, targetY: 9000 }], 1);
```

**Scripts**

- `lint` — `eslint src/`
- No tests yet (ROADMAP P0.3, golden-master determinism tests planned).

**Links**

- [Root README](../../README.md) · [ARCHITECTURE.md §6 Game engines](../../ARCHITECTURE.md)
- Worker app: [`apps/game-servers/game-rts-aoe`](../../apps/game-servers/game-rts-aoe)
- Types: [`packages/shared-types`](../shared-types) · Tick rate / balance values: [`packages/game-configs/src/index.ts`](../game-configs/src/index.ts) (canonical)
