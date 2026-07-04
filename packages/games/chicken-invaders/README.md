# @ascii-game/game-chicken-invaders

> Package/gameId remain `chicken-invaders` (display-only rename to "ASCII Shooter"
> — the id keys routing, topology, and Redis; see ROADMAP 4B decision log).

**Purpose** — **ASCII Shooter** (inspired by Chicken Invaders; [design](../../../docs/designs/chicken-invaders.md)): a 100-level fixed-shooter campaign — formation waves (SWAY/WHEEL/DIVE), six enemy kinds, mini/main bosses, bonus rounds, four weapons with overheat. Also the framework's **acceptance test** — one folder + registry lines, zero new server code.

**Status** — Implemented (ROADMAP 4B). Enemy/boss-segment positions are **derived** (pure integer pattern functions + an integer sine table, no `Math.sin`), so serialized state stays tiny. Campaign to level 100 (VICTORY on clearing it), shared defeat when all players die; wingman bots EASY→INSANE ([BOTS.md §2.4](../../../docs/BOTS.md)).

**Public API / Endpoints** — `./manifest` (balance + campaign curves + weapons + sounds + 4 bot profiles + sprites) · `./engine` (`chickenInvadersServer`; exports `chickenPos`/`formationOrigin`/`hash32` and `campaign.ts` helpers — the client renders through the same pure functions) · `./client` (`chickenInvadersClient`: held-key + mouse-follow + joystick, overheat/shield HUD, segmented boss render, ZzFX SFX).

**Usage** — generic worker via `GAME_ID=chicken-invaders` (port 8085); goldens: `bun test`; headless: `bun run ../../game-simulator/src/cli.ts chicken-invaders --bots 2 --difficulty HARD --ticks 10000`.

**Scripts** — `lint` · `typecheck` · `test` (campaign curves, enemy composition, segmented-boss erosion/weak-point, weapons + overheat, gift semantics, wingman bot, golden pinned).

**Links** — [root README](../../../README.md) · [design doc](../../../docs/designs/chicken-invaders.md) · [BOTS.md](../../../docs/BOTS.md) · [game-engine-sdk](../../game-engine-sdk/README.md).
