# Bot/AI System — Single-Player and Bot Seats

| | |
|---|---|
| **Status** | **Implemented** (framework 2026-07-03 ROADMAP 1.10; per-game bots 2026-07-03 ROADMAP 2a–2d). Live end-to-end: bot seats via `create-room {bots}` (exposed in the lobby form), difficulty profiles in manifests, per-seat deterministic PRNG, the same validated pipeline as humans, and `packages/game-simulator` determinism/liveness gates with 10k-tick acceptance runs. Deltas: contracts live in `shared-types/src/engine.ts` (`IBotController`) and `manifest.ts` (`BotDifficultyProfile`), not a separate `bots.ts`; the turn-based driver is `ServerGameModule.currentTurnPlayerId` + a runtime think-delay scheduler; Uno INSANE's "1-ply lookahead" is a follow-up-count self-lookahead (see `packages/games/uno/src/bot.ts`). Shipped tiers EASY→INSANE: Uno (§2.1), zombie wingman (§2.2), AoE 3-state RTS (§2.3), chicken wingman (§2.4). SC has no bot (demo — ROADMAP 2e decision). |
| **Date** | 2026-07-02 (framework implemented 2026-07-03) |
| **Delivers** | Single-player mode (1 human + bots in an ordinary room), multiplayer bot backfill (seam), difficulty levels EASY→INSANE, and a headless simulator that doubles as a CI gate |

**Core idea:** a bot is just another **seat** whose inputs come from a deterministic function instead of a socket. Bots read the same state the engine produces and emit inputs through the same validation pipeline as humans — no separate game mode, no privileged path, no second code path to maintain. Single-player *is* multiplayer with N−1 bot seats.

---

## 1. Contracts

### 1.1 `packages/shared-types/src/bots.ts`

```ts
export type BotDifficulty = 'EASY' | 'MEDIUM' | 'HARD' | 'INSANE';

/** Difficulty = data. All values integer / fixed-point (×1000). */
export interface BotDifficultyProfile {
  reactionDelayTicks: number;      // bot re-plans every N ticks
  actionsPerSecondFixed: number;   // APS cap ×1000 (2500 = 2.5 actions/s), token bucket
  mistakeRatePermille: number;     // 0..1000: chance per decision to take a random LEGAL action
  aimJitterFixed: number;          // max ± fixed-point offset applied to targeted coordinates
  strategyTier: number;            // 0..3: index into scripted strategy/build-order tables
  lookaheadDepth: number;          // plies of simulated engine.update (turn-based)
  thinkDelayTicksMin: number;      // turn-based humanizing delay (scheduler ticks, NOT wall clock)
  thinkDelayTicksMax: number;
}

export interface IBotController<TState, TInput> {
  readonly seatId: number;
  readonly playerId: string;       // deterministic: `bot:<roomId>:<seatIndex>`
  /** REALTIME: called once per tick by the runtime BEFORE the input drain.
   *  Must be a pure function of (state, tick, prng). May return []. */
  onTick?(state: TState, tick: number, prng: PRNG): TInput[];
  /** TURN_BASED: called when the current turn belongs to this seat,
   *  after the deterministic think-delay has elapsed. */
  onTurn?(state: TState, turnNumber: number, prng: PRNG): TInput;
}
```

### 1.2 Wiring

- The factory is `ServerGameModule.createBot(seat, difficulty, config)` ([FOUNDATION.md §2.2](./FOUNDATION.md)); implementations live at **`packages/games/<id>/src/bot.ts`**, colocated with the engine. Rationale: bots must share the engine's exact `TState`/`TInput` and its *legal-move helpers* (a bot that computes legality differently from `validateInput` emits rejected inputs); colocation makes that a same-file import, keeps bots under the same determinism lint and golden harness, and avoids one-more-package per game.
- Difficulty profiles are declared per game in `GameConfig.botSupport.profiles` (typed — deliberately not in the untyped `balance` record), so docgen documents them and the lobby validates requested difficulties against them.
- The tick driver polls each bot seat every tick (realtime) or on turn ownership (turn-based); outputs pass **the same** `validateInput` gate and queue as human inputs.

### 1.3 Determinism rules (normative)

1. **Separate PRNG streams.** The runtime owns one PRNG per bot seat, seeded `FNV1a(`${roomSeed}:${seatId}`)`, advanced only by that bot. Bot randomness never perturbs the engine's in-state PRNG — golden-master hashes of engine state remain valid with bots on or off; bot inputs are recorded in the replay log exactly like human inputs.
2. **Reconstructible memory.** Bots may keep internal scratch (token bucket, cached plan) but it must be rebuildable from `(state, tick)` — required for mid-game backfill (§1.5) and snapshot restore, where the factory is invoked against an in-progress state.
3. **No wall clock, no `Math.random`** — same ESLint bans as engines (bot.ts sits inside the engine's lint scope).
4. **Fairness symmetry.** Bots read the same `TState` clients receive. Where server state contains hidden information (Uno stores all hands), bots consume it only through per-game view helpers (`getBotView(state, seatId)`) that strip what that seat could not see — opponent hand *sizes* yes, contents no. Enforced by a unit test: bot decisions must be invariant under permutation of hidden fields.

### 1.4 How one bot implementation scales across difficulties

A fixed decision pipeline inside `onTick`/`onTurn`, driven entirely by the profile:

1. **Cadence gate** — act only when `(tick + seatIndex * 7) % reactionDelayTicks === 0` (the seat offset staggers bots off each other's ticks).
2. **APS gate** — deterministic token bucket refilled `actionsPerSecondFixed / tickRateHz` per tick.
3. **Plan** — strategy code selected by `strategyTier` produces the best action(s).
4. **Mistake roll** — if `prng.rangeFixed(0, 999) < mistakeRatePermille`, replace the plan with a uniformly random *legal* action (mistakes look human, never broken).
5. **Aim jitter** — targeted coordinates get `prng.rangeFixed(-aimJitterFixed, +aimJitterFixed)` per axis.

Example zombie presets: EASY `{reactionDelayTicks: 15, actionsPerSecondFixed: 1000, mistakeRatePermille: 300, aimJitterFixed: 4000, strategyTier: 0}` → INSANE `{reactionDelayTicks: 2, actionsPerSecondFixed: 8000, mistakeRatePermille: 0, aimJitterFixed: 250, strategyTier: 3}`.

### 1.5 Lifecycle integration

- **Create:** `CreateRoomPayload += bots?: { difficulty: BotDifficulty }[]`; the runtime materializes bot seats during `STARTING`; they count toward `maxPlayers` and satisfy `minPlayersToStart` (so single-player Uno starts).
- **Lobby visibility:** `RoomMetadata += botCount` → room browser shows "2/4 (1 bot)".
- **Identity:** `playerId = bot:<roomId>:<seatIndex>`; username picked deterministically from a name list via the seat PRNG ("BOT Miso", "BOT Tofu", …).
- **Turn-based think-delay:** the event-driven driver runs a coarse 4 Hz scheduler for turn timers; when the current turn is a bot seat, it waits `prng.rangeFixed(thinkDelayTicksMin, thinkDelayTicksMax)` *scheduler ticks* (≈0.5–2.5 s), then calls `onTurn` — a deterministic count, never milliseconds.
- **Mid-game backfill (seam now, behavior later):** the roster gains `replaceSeatOccupant(seatId, HUMAN|BOT)`; on human disconnect past the grace window the runtime *may* hand the seat to `createBot` against the live state (why §1.3.2 requires reconstructible memory). Ship the method + FSM hook in Phase 1; enable per-game in Phase 2.
- **Why server-side:** bot inputs face the same anti-cheat validation; bots survive any client's tab lifecycle; replays record bot inputs in the same log; cost is microseconds of pure TS per tick on the VPS. A future **offline in-browser mode** is possible (engines and bots are pure TS with no server imports) and explicitly out of scope.

---

## 2. Per-game bot designs

All algorithms are pure functions of `(state, tick, prng, profile)` using only `core-math`. File: `packages/games/<id>/src/bot.ts`.

### 2.1 Uno

Export `getLegalMoves(hand, topCard, currentColor): UnoCard[]` — shared with the engine (Phase 2 makes `validateInput` use it too, closing F-36b with one function).

- **EASY** — random legal card; no legal card → `ACT_DRAW`. Wild color random.
- **MEDIUM** — score each legal card: +count of same color in hand (color counting), +2 if number card (spend numbers, save wilds), −3 for WILD/WILD_DRAW_4 while another legal play exists. Wild declaration = most common color in hand.
- **HARD** — MEDIUM + punish: if the next seat's hand size ≤ 2, +6 to SKIP/REVERSE/DRAW_2/WILD_DRAW_4; prefer colors scarce in the discard pile.
- **INSANE** — 1-ply lookahead: the engine is pure, so the bot calls `engine.update(clone(view), [candidate])` per legal move and scores the outcome (own hand size, opponents' hand sizes, estimated reply probability from the *visible* discard distribution — never actual opponent hands). `lookaheadDepth` caps simulations.

### 2.2 Zombie Invasion — co-op hero wingman

Per decision tick: bucket `state.zombies` into a coarse 16×16 density grid (O(n), reused Int32Array).
- **Kite:** if nearest-zombie distance < `kiteRadiusFixed`, MOVE along the inverse of the summed unit vectors to the k=5 nearest zombies, clamped to `mapDimensions`.
- **Cohesion:** otherwise MOVE toward the centroid of human heroes, stopping at a min-separation ring.
- **Shoot:** SHOOT the nearest zombie in range whenever the weapon cooldown allows, `targetX/Y` + aim jitter. *Depends on Phase-2 combat (ROADMAP 2b); until then the bot ships movement-only.*
- Difficulty: reaction cadence 15→2 ticks, `aimJitterFixed` 4000→250, mistakes = fire at the 2nd-nearest or skip a shot.

### 2.3 RTS — AoE (and SC if retained)

Three-state machine, ~150 LoC per game (documented once; resist a shared RTS-bot package until a third RTS exists):
- **ECONOMY** — keep every owned villager non-idle (nearest resource via linear scan); TRAIN_VILLAGER while `count < villagerTarget[strategyTier]` and resources allow.
- **ARMY** — train combat units until `armyTarget[strategyTier]`.
- **ATTACK** — at `attackTick[strategyTier]` (EASY ≈ tick 9000 at 15 Hz ≈ 10 min; INSANE at first threshold) ATTACK the nearest enemy unit, else the enemy base; HARD+ retreats when own army < ⅔ of the visible enemy army.
- Targets/thresholds are `balance` data. *Hard dependency: gathering, training, and combat are Phase-2 engine work (ROADMAP 2d) — ship a movement-only "wanderer" tier first to validate the pipeline (Phase 1, PR10).*

### 2.4 Chicken Invaders

Chickens, waves, and bosses are **engine content** — deterministic functions of tick + in-state PRNG inside `update()`, never bot seats. The bot is an optional co-op **wingman**: each decision tick, pick the nearest chicken (or boss) by |Δx|, MOVE toward its column (+jitter), FIRE when the cooldown is ready and roughly aligned; **dodge override** — if any egg is inside the threat window with `|eggX − shipX| < dodgeRadiusFixed`, roll the PRNG against the per-difficulty dodge probability and move away. Difficulty = accuracy jitter + dodge permille (300/600/850/990). Full game spec: [designs/chicken-invaders.md](./designs/chicken-invaders.md).

---

## 3. Simulator — `packages/game-simulator` (dev-only, never deployed)

`src/cli.ts`, `src/simulate.ts`, `src/report.ts` (~250 LoC).

```
pnpm simulate <gameId> --bots 4 --difficulty HARD --seed 42 --ticks 10000 --runs 2
```

Loop: resolve the game's `ServerGameModule` from the registry → `createEngine({seed,…}).initialize()` → create bots → per tick: collect `onTick`/`onTurn` outputs → `validateInput` → `update`; every 100 ticks fold `FNV1a(serializeState(state))` into a running **replay hash**.

Three gates it provides:

1. **Determinism (CI):** `--runs 2` must produce identical replay hashes; per-game pinned hashes live in `packages/games/<id>/test/bot-golden.test.ts` (intentional changes update the pin in the same PR).
2. **Liveness (CI):** the simulation must reach a terminal phase (or survive N waves) within the tick budget — this automatically catches soft-locks of the F-36c class (Uno's empty-draw-pile freeze would have failed this gate on day one).
3. **Balance (report):** `--seeds 1..200` prints win distribution per seat/difficulty and average game length (first-player advantage in Uno, RTS tier win rates). The harness measures; humans judge.
