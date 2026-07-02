# @ascii-game/game-logic-uno

**Purpose** — Pure `IGameEngine<UnoGameState, UnoInput>` implementation of the UNO card game as a turn-based state machine. It contains no I/O or network code; the `game-uno` worker drives it. Deck construction and the Fisher–Yates shuffle are deterministic via the seeded `PRNG` from `core-math`.

**Status** — Implemented. Nuance: join/draw/discard, turn rotation, and win detection (empty hand → `FINISHED` + `winnerId`) work, but action cards (`SKIP`, `REVERSE`, `DRAW_2`, `WILD_DRAW_4`) currently apply no special effect, discard legality (color/value match) is not validated ([F-36](../../docs/ARCHITECTURE_REVIEW.md); ROADMAP 2a). An exhausted draw pile is refilled from the discard pile (reversed, keeping the top card) and the turn always advances, so the empty-pile soft-lock is fixed (F-36c). Play starts when a second player joins. Unlike the other engines, `update` deep-clones state (immutable style) instead of mutating in place.

**Public API / Endpoints**

- `UnoGameEngine` — the only export; implements `initialize`, `validateInput` (turn ownership + card possession), `update`, and JSON-based `serializeState`/`deserializeState`.
- State/input types (`UnoGameState`, `UnoInput`, `UnoCard`, `CardColor`, `CardValue`) live entirely in `packages/shared-types` (`src/uno.ts`), not in this package.

**Usage**

```ts
import { UnoGameEngine } from "@ascii-game/game-logic-uno";

const engine = new UnoGameEngine();
let state = engine.initialize({ roomId: "r1", gameId: "uno", maxPlayers: 4, seed: 42 });
state = engine.update(state, [{ type: "ACT_JOIN", playerId: "p1" }], 0);
```

**Scripts**

- `lint` — `eslint src/`
- No tests yet (ROADMAP P0.3, golden-master determinism tests planned).

**Links**

- [Root README](../../README.md) · [ARCHITECTURE.md §6 Game engines](../../ARCHITECTURE.md)
- Worker app: [`apps/game-servers/game-uno`](../../apps/game-servers/game-uno)
- Types: [`packages/shared-types`](../shared-types) · Tick rate / player caps: [`packages/game-configs/src/index.ts`](../game-configs/src/index.ts) (canonical)
