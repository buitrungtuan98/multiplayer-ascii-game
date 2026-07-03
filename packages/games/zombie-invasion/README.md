# @ascii-game/game-zombie-invasion

**Purpose** — Zombie Invasion as a foundation game package ([FOUNDATION.md §2](../../../docs/FOUNDATION.md)): one folder holding the manifest (config/balance/docs/sprites), the engine on `BaseGameEngine`, the wingman bot, and the client module.

**Status** — Implemented (ROADMAP 2b). Full co-op survival loop: SHOOT hitscan (per-hero cooldown, aim-snap radius, range — all balance-driven), zombie contact damage on a cadence, hero death → spectate, **wave system** (perimeter PRNG spawns, per-wave count/hp growth, inter-wave grace), team wipe → FINISHED, team score + per-player kills. Wingman bot tiers EASY→INSANE per [BOTS.md §2.2](../../../docs/BOTS.md): kite/cohesion/shoot pipeline with aim jitter and human-looking mistakes (2nd-nearest target or a skipped shot).

**Public API / Endpoints** — `./manifest` (data-only `GameManifest<ZombieBalance>`, incl. 4 `botSupport.profiles`) · `./engine` (`zombieServer: ServerGameModule` with `createBot`) · `./client` (`zombieClient: ClientGameModule` — WASD move, click to shoot, tracers, wave/score HUD, spectate + wipe banners).

**Usage** — the generic worker hosts it via `GAME_ID=zombie-invasion`; goldens: `bun test`; headless run: `bun run ../../game-simulator/src/cli.ts zombie-invasion --bots 2 --difficulty HARD --ticks 10000`.

**Scripts** — `lint` · `typecheck` · `test` (combat/wave behavior, wingman bot, golden with snapshot round-trip — re-pinned for the 2b behavior change, see test header).

**Links** — [root README](../../../README.md) · [FOUNDATION.md](../../../docs/FOUNDATION.md) · [BOTS.md](../../../docs/BOTS.md) · [game-engine-sdk](../../game-engine-sdk/README.md).
