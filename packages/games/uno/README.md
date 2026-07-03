# @ascii-game/game-uno

**Purpose** — UNO as a foundation game package ([FOUNDATION.md §2](../../../docs/FOUNDATION.md)): one folder holding the manifest (config/balance/docs/sprites), the engine on `BaseGameEngine`, the shared rules helpers, the bot tiers, and the client module.

**Status** — Implemented (ROADMAP 2a). Full card effects (SKIP; REVERSE — flips `direction`, acts as SKIP for 2 players; DRAW_2/WILD_DRAW_4 force-draw + skip; wilds declare a color, enforced), discard legality via the **one** `rules.ts` implementation shared by `validateGameInput` and the bot (closes F-36b), PRNG-driven reshuffle of an exhausted pile, and score tally on win (numbers face value, actions/wilds from balance). Bots EASY→INSANE per [BOTS.md §2.1](../../../docs/BOTS.md) drive full games headlessly (simulator liveness gate) and in live rooms via the runtime's turn scheduler.

**Public API / Endpoints** — `./manifest` (data-only `GameManifest<UnoBalance>`, incl. `botSupport.profiles`) · `./engine` (`unoServer: ServerGameModule` with `createBot` + `currentTurnPlayerId`; re-exports `getLegalMoves`/`isLegalPlay`) · `./client` (`unoClient: ClientGameModule`; face-card sprites generated per card id; wild color-picker overlay).

**Usage** — the generic worker hosts it via `GAME_ID=uno`; goldens: `bun test`; headless bot game: `bun run ../../game-simulator/src/cli.ts uno --bots 3 --difficulty HARD`.

**Scripts** — `lint` · `typecheck` · `test` (rules + effects behavior, bot determinism/fairness, golden with snapshot round-trip — re-pinned for the 2a rule change, see test header).

**Links** — [root README](../../../README.md) · [FOUNDATION.md](../../../docs/FOUNDATION.md) · [BOTS.md](../../../docs/BOTS.md) · [game-engine-sdk](../../game-engine-sdk/README.md).
