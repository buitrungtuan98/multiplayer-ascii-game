# @ascii-game/game-aoe-1

**Purpose** — Age of Empires 1 ASCII Edition as a foundation game package ([FOUNDATION.md §2](../../../docs/FOUNDATION.md)): one folder holding the manifest (config/balance/docs/sprites), the engine on `BaseGameEngine`, the client module, and (later) the bot.

**Status** — Partial. Engine ported from `game-logic-aoe` with tick-for-tick parity (tree seeding / spawn layout / dominant-axis movement via `MovementSystem.stepToward`); balance from the manifest (F-33). Trees drop the legacy dead `resources` field (`balance.treeWood` keeps the value); gathering and combat are ROADMAP 2d.

**Public API / Endpoints** — `./manifest` (data-only `GameManifest<AoeBalance>`) · `./engine` (`aoeServer: ServerGameModule`) · `./client` (`aoeClient: ClientGameModule` — ISO camera, click-select/click-move).

**Usage** — the generic worker hosts it via `GAME_ID=aoe-1`; goldens: `bun test`.

**Scripts** — `lint` · `typecheck` · `test` (parity + golden with snapshot round-trip).

**Links** — [root README](../../../README.md) · [FOUNDATION.md](../../../docs/FOUNDATION.md) · [game-engine-sdk](../../game-engine-sdk/README.md).
