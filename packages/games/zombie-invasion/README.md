# @ascii-game/game-zombie-invasion

**Purpose** — Zombie Invasion as a foundation game package ([FOUNDATION.md §2](../../../docs/FOUNDATION.md)): one folder holding the manifest (config/balance/docs/sprites), the engine on `BaseGameEngine`, and (later) the bot and client module.

**Status** — Partial. Engine ported from `game-logic-zombie` with tick-for-tick parity (movement/spawn/chase); adds map clamping (F-37) and balance from the manifest (F-33). No combat/waves/win-lose yet — ROADMAP 2b.

**Public API / Endpoints** — `./manifest` (data-only `GameManifest<ZombieBalance>`) · `./engine` (`zombieServer: ServerGameModule`) · `./client` (ClientGameModule, added with the game shell).

**Usage** — the generic worker hosts it via `GAME_ID=zombie-invasion`; goldens: `bun test`.

**Scripts** — `lint` · `typecheck` · `test` (parity + golden with snapshot round-trip).

**Links** — [root README](../../../README.md) · [FOUNDATION.md](../../../docs/FOUNDATION.md) · [game-engine-sdk](../../game-engine-sdk/README.md).
