# @ascii-game/game-uno

**Purpose** — UNO as a foundation game package ([FOUNDATION.md §2](../../../docs/FOUNDATION.md)): one folder holding the manifest (config/balance/docs/sprites), the engine on `BaseGameEngine`, the client module, and (later) the bot.

**Status** — Partial. Engine ported from `game-logic-uno` with card-for-card parity (deck/shuffle/deal/draw/Phase-0 reshuffle/turn/win); adds seat lifecycle (deal on SYS_JOIN, opening flip on SYS_START, leaver's hand returns to the pile bottom) and turn-timer auto-draw (SYS_TURN_TIMEOUT). Color/value match legality and DRAW_2/WILD_DRAW_4 effects are still unimplemented — ROADMAP 2a.

**Public API / Endpoints** — `./manifest` (data-only `GameManifest<UnoBalance>`) · `./engine` (`unoServer: ServerGameModule`) · `./client` (`unoClient: ClientGameModule`; face-card sprites are generated dynamically per card id).

**Usage** — the generic worker hosts it via `GAME_ID=uno`; goldens: `bun test`.

**Scripts** — `lint` · `typecheck` · `test` (parity + golden with snapshot round-trip).

**Links** — [root README](../../../README.md) · [FOUNDATION.md](../../../docs/FOUNDATION.md) · [game-engine-sdk](../../game-engine-sdk/README.md).
