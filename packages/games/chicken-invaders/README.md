# @ascii-game/game-chicken-invaders

**Purpose** — Chicken Invaders ASCII as a foundation game package ([design](../../../docs/designs/chicken-invaders.md)): fixed-shooter with formation waves (SWAY/WHEEL/DIVE), eggs, drops, and a boss every 5th wave. Beyond being a game, this title is the framework's **acceptance test** — built with `pnpm new-game` as one folder + scaffolder-inserted registry lines, zero new server code.

**Status** — Implemented (ROADMAP 2c). Chicken positions are **derived** (origin + slot offset via pure integer pattern functions — an integer sine table, no `Math.sin`), so serialized state stays tiny. Endless co-op waves, shared defeat, per-player score/lives/weapon-levels/missiles; wingman bots EASY→INSANE with dodge-permille 300→990 ([BOTS.md §2.4](../../../docs/BOTS.md)).

**Public API / Endpoints** — `./manifest` (full balance sheet + 4 bot profiles + sprites) · `./engine` (`chickenInvadersServer`; exports `formationOrigin`/`diveOffset`/`chickenPos` — the client renders chickens through the same pure functions) · `./client` (`chickenInvadersClient`: A/D + Space/M, click to fire, HUD, boss hp bar).

**Usage** — the generic worker hosts it via `GAME_ID=chicken-invaders` (port 8085); goldens: `bun test`; headless: `bun run ../../game-simulator/src/cli.ts chicken-invaders --bots 2 --difficulty HARD --ticks 10000`.

**Scripts** — `lint` · `typecheck` · `test` (pattern units, combat/wave/boss behavior, wingman bot, golden pinned at first release).

**Links** — [root README](../../../README.md) · [design doc](../../../docs/designs/chicken-invaders.md) · [BOTS.md](../../../docs/BOTS.md) · [game-engine-sdk](../../game-engine-sdk/README.md).
