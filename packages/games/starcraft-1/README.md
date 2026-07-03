# @ascii-game/game-starcraft-1

**Purpose** — StarCraft ASCII Edition as a foundation game package ([FOUNDATION.md §2](../../../docs/FOUNDATION.md)): one folder holding the manifest (config/balance/docs/sprites), the engine on `BaseGameEngine`, and the client module.

**Status** — Partial. Engine ported from `game-logic-starcraft` with tick-for-tick parity (spawn layout, 8-direction movement via `MovementSystem.stepToward`, flyer double speed); balance now comes from the manifest instead of hardcoded constants. No combat, mining, or win/lose yet — same scope as the legacy prototype.

**Public API / Endpoints** — `./manifest` (data-only `GameManifest<ScBalance>`) · `./engine` (`scServer: ServerGameModule`) · `./client` (`scClient: ClientGameModule` — iso camera, MUTALISK shadow/z-offset rendering, click select + move orders).

**Usage** — the generic worker hosts it via `GAME_ID=starcraft-1`; goldens: `bun test`.

**Scripts** — `lint` · `typecheck` · `test` (parity + golden with snapshot round-trip).

**Links** — [root README](../../../README.md) · [FOUNDATION.md](../../../docs/FOUNDATION.md) · [game-engine-sdk](../../game-engine-sdk/README.md).
