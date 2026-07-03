# @ascii-game/game-aoe-1

**Purpose** — Age of Empires 1 ASCII Edition as a foundation game package ([FOUNDATION.md §2](../../../docs/FOUNDATION.md)): one folder holding the manifest (config/balance/docs/sprites), the engine on `BaseGameEngine`, the 3-state RTS bot, and the client module.

**Status** — Implemented (ROADMAP 2d): the minimal complete RTS loop. **Gather** — villagers chop trees (tree hp = its wood store) straight into the stockpile (the classic carry-and-deposit shuttle is an intentional simplification); **train** — one TC production slot per player, villagers cost finite food, clubmen cost renewable wood; **combat** — chase + range/cooldown strikes; **win/lose** — losing your Town Center eliminates you (units collapse, you spectate), last player standing of ≥ 2 wins. Bot per [BOTS.md §2.3](../../../docs/BOTS.md): ECONOMY (keep villagers chopping, train to the tier's targets) → ARMY (clubmen) → ATTACK at the tier's tick, with tier ≥ 2 retreating when outnumbered — all thresholds are balance data.

**Public API / Endpoints** — `./manifest` (`GameManifest<AoeBalance>` incl. bot thresholds + 4 profiles) · `./engine` (`aoeServer: ServerGameModule` with `createBot`) · `./client` (`aoeClient` — ISO camera; click-select, click-tree to gather, click-enemy to attack, click-ground to move, V/C to train; stockpile/production HUD).

**Usage** — the generic worker hosts it via `GAME_ID=aoe-1`; goldens: `bun test`; headless match: `bun run ../../game-simulator/src/cli.ts aoe-1 --bots 2 --difficulty INSANE --ticks 10000`.

**Scripts** — `lint` · `typecheck` · `test` (economy/production/combat/elimination behavior + a full INSANE-vs-EASY bot match to Town-Center kill; golden re-pinned for the 2d change, see test header).

**Links** — [root README](../../../README.md) · [FOUNDATION.md](../../../docs/FOUNDATION.md) · [BOTS.md](../../../docs/BOTS.md) · [game-engine-sdk](../../game-engine-sdk/README.md).
