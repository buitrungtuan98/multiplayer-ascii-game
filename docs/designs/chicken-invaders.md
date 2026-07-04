# Game Design — ASCII Shooter (gameId: chicken-invaders)

| | |
|---|---|
| **Status** | **Implemented** (ROADMAP 4B) + **client polish 4B+** (§12: responsive/DPR canvas, client-side prediction, juice layer, accessibility toggles) + **difficulty presets 4B++** (§13) + **daily/weekly seed challenge** (§14) + **match replay** (§15). Display-only rename of the former "Chicken Invaders" title — the `gameId`, package, routing, topology, and Redis keys stay `chicken-invaders` (rename blast-radius vs value; see ROADMAP decision log 2026-07-04). |
| **Purpose** | Besides being a game: the framework's **acceptance test** — one folder + registry lines, zero new server code. The 4B upgrade also proved the framework's *reusable* seams (per-room `gameOptions`, RAM stats, joystick contract, sound manager, progression curves). |
| **Pattern** | This document is the per-game design-doc template (`docs/designs/<gameId>.md`). It describes **as-built** behavior; the source of truth for exact shapes is `packages/shared-types/src/games/chicken-invaders.ts` + `packages/games/chicken-invaders/src/`. |

An ASCII fixed-shooter (inspired by Chicken Invaders): ships at the bottom, alien formations sweeping above, plasma raining down, drops upgrading your gun, mini/main bosses, and bonus rounds — a **100-level campaign**. Co-op 1–4; single-player = 1 human + optional wingman bots ([BOTS.md §2.4](../BOTS.md)).

## 1. Registry entry

| Field | Value |
|---|---|
| `gameId` | `chicken-invaders` (unchanged) · `gameTitle` `"ASCII Shooter"` |
| `gameType` | `LOCKSTEP_REALTIME`, `tickRateHz: 30` |
| `maxPlayers` / `minPlayersToStart` | 4 / 1 |
| `mapDimensions` | `{ x: 80000, y: 50000 }` (80×50 cells, fixed-point ×1000) |
| `seedPolicy` / `persistence` | `RANDOM_PER_ROOM` / `EPHEMERAL` |
| `inputPolicy` | `{ ratePerSecond: 10, burst: 20 }` (held-state inputs need headroom) |
| `checkpoint` | `{ maxStartLevel: 100 }` (lobby offers "start from level N" per player name) |
| `botSupport` | `maxBots: 3`, profiles EASY→INSANE (wingman) |

## 2. State (`packages/shared-types/src/games/chicken-invaders.ts`, `ChickenInvadersStateV3`)

Extends `BaseGameState` (`phase`, `seats`, `rngState`, `tick`). Key fields:
- `players[]` — `x` (fixed-point; y is `shipYFixed`), `lives`, `score`, `weaponType` (`BLASTER|SPREAD|LASER|TESLA`), `weaponLevel 1..4`, `missiles`, `food` (accumulator), `fireCooldownUntil`, `respawnUntil`, `shieldUntil`, `heat`/`overheatUntil`, and held-input intent `heldDir`/`moveTargetX` (−1 = none)/`autoFire`.
- `wave` — `index` (campaign level 1..100), `mode` (`FORMATION|MINI_BOSS|MAIN_BOSS|BONUS_METEOR|BONUS_GIFT`), `patternId`, `phaseTick`, `speedPermille` + `hpScalePermille` (stamped at spawn), `chickens[]` (`slotCol/slotRow/hp/k` kind id), `diveChickenId`, `graceUntilTick`, `endTick` (bonus timer).
- `boss | null` — `kind` (`MINI|MAIN`), `hp/maxHp`, `x/y/phase`, `speedPermille`, `nextFireTick`, `burstLeft`, `segSeed` (seeds the deterministic segment erosion + weak-point walk).
- `playerShots[]` (`vx?/vy?/pierceLeft?/lastHitId?`), `eggs[]` (`vx?` for aimed shots), `drops[]` (`GIFT|FOOD|MISSILE|SHIELD`, `weaponType?`), `meteors[]`, `arcs[]` (tesla render, reset each tick), `outcome` (`VICTORY|DEFEAT|null`), `nextEntityId`.

**Derived positions (determinism policy §3):** enemy and boss-segment positions are pure integer functions of `(patternId, scaledPhase, slot/segment)` — `chickenPos`, `formationOrigin`, `bossSegments` — used identically by engine and client. The formation clock is scaled by `speedPermille` (`scaledPhase`, with boundary-crossing detection so period triggers don't alias at high speed). No `Math.sin`/`Math.random` in the engine; randomness is the in-state PRNG only.

## 3. Inputs & held-state model (ROADMAP 4B-5)

`ChickenInvadersClientInput`: `MOVE {dx}` (legacy nudge, kept one release) · `MOVE_DIR {dir}` (held; engine applies `shipSpeedFixed` every tick) · `MOVE_TO {x}` (walk toward a pointer/finger target) · `FIRE` · `SET_AUTOFIRE {on}` · `USE_MISSILE`. Held intent is applied in the reduce's per-player step, gated off for disconnected seats and cleared on final death. This makes mobile auto-fire cost ~2 frames per gesture and fixes the OS-key-repeat rate-limit drop at the root.

## 4. Difficulty curves (ROADMAP 4B-6 — exact product formulas, integer permille)

Reusable helpers in `game-engine-sdk/src/progression.ts`; game-specific wrappers in `src/campaign.ts`.

| Quantity | Formula | Implementation |
|---|---|---|
| Enemy HP | Base×(1+0.15ΔL+0.002ΔL²) | `hpMult = 1000 + 150(L−1) + 2(L−1)²` (L100 = 35452‰) |
| Enemy speed | Base×(1+0.03ΔL), cap ×2.5 | `speedMult = min(1000+30(L−1), 2500)` (cap binds from L51), applied to the scaled clock |
| Enemy fire | Base_CD/(1+0.02ΔL), min 0.5 s | formation = probabilistic micro-rate `×(1+0.02ΔL)`; **bosses = explicit cooldown** `max(15 ticks, base×1000/rateMult)` |

Co-op scaling: enemy HP ×(1 + 0.35 × extra living players), stamped at spawn (`coopHpPerExtraPlayerPermille`). Player damage curve: +1.2 %/level (`playerDamageLevelPermillePerLevel`) — the tuning lever against the quadratic HP. Set either knob to 0 for pure-spec behavior.

## 5. Level composition (`campaign.ts`, PRNG-free)

`levelMode(L)`: main boss at L%10, mini-boss at L%5, a bonus round the level after each main boss (11 meteor, 21 gift, alternating), else formation. Six enemy kinds ramp in by intro-level + divisor and are placed deterministically (`slotKind`): **GRUNT** (baseline) · **SWARM** (weak, fast fire) · **TANK** (top row, ×3 HP) · **DIVER** (dives on the scaled clock) · **SHOOTER** (aimed plasma) · **PHANTOM** (phases in/out — untargetable and silent while hidden). Composition is rng-free so formations are predictable and never perturb the PRNG stream.

## 6. Bosses — segmented ASCII, moving weak point (ROADMAP 4B-6)

The body is a `bossSegCols × bossSegRows` grid of ASCII segments derived from `hp/maxHp` + `segSeed`:
- **Partial destruction (Space-Invaders style):** as HP drops, segments erode away in a fixed per-boss order (holes let shots pass through); at most `bossErosionPermille` of the body erodes, so it never fully vanishes before death.
- **Weak point:** re-selected among the surviving segments each 10 % HP bucket (`bossWeakHitPermille` ×2.5 damage vs `bossBodyHitPermille` ×0.6 elsewhere); the client flashes it. Boss fire erupts from the weak segment's column.
- **Mini-boss** (÷5): ×5 grunt HP + a grunt escort row, aimed single eggs. **Main boss** (÷10): ×15 HP; below 50 % HP it **enrages** — switches from an aimed 3-burst to a 7-egg spread and sweeps/fires faster (enrage is derived from HP, never a stored flag, so late-join/round-trip can't desync it). Clearing the level-100 main boss sets `outcome = 'VICTORY'`.

## 7. Weapons, overheat & drops (ROADMAP 4B-7)

Four weapons (per-level `damage`/`cooldown`/`heatPerShot` + model params in the balance sheet): **BLASTER** parallel pellets · **SPREAD** fan (`vx`) · **LASER** piercing beam (`vy`, `pierceLeft`, one hit/entity via `lastHitId`) · **TESLA** hitscan chaining to nearby enemies (writes `arcs`). **Overheat:** each volley adds heat; idle guns bleed it; hitting the 1000‰ gauge locks the gun for `overheatLockTicks`. Heavy/fast weapons overheat under sustained fire; a weak BLASTER L1 never does. **Drops:** GIFT carries a weapon type (same type → +1 level cap 4, different → switch keeping level, death → −1 level keeping type); SHIELD = timed invuln with guns hot; FOOD accumulates (12 → +missile, 40 → +life). Missile kills roll no drops.

## 8. Win / lose & bonus rounds

Endless is replaced by a bounded campaign: `isGameOver` returns true once `outcome` is set — `VICTORY` on clearing level 100, `DEFEAT` (`??=`, so a same-tick clear wins the tie) when all players are dead. Bonus rounds (`BONUS_METEOR`: destructible falling meteors, food-heavy drops; `BONUS_GIFT`: gift-rain) end on a timer (`endTick`) — structural liveness even with idle bots.

## 9. System integration (RAM, ROADMAP 4B-2/3/4)

Server-authoritative, all in the existing in-memory Redis (no accounts, no browser storage; resets on restart):
- **Leaderboards** day/week/month — the worker writes each human's `{score, level}` at `Room.finish()` via `ServerGameModule.extractResult`; the lobby serves `GET /api/leaderboard?gameId&period`.
- **Play counts** — `plays:<gameId>` INCR on create/join; both catalogs sort by `GET /api/game-stats`.
- **Checkpoints** — highest level reached, keyed by normalized player name (`GET /api/checkpoint`); the lobby's start-level selector offers 1..unlocked and threads `options.startLevel` → Redis `gameOptions` → `RoomInitConfig.gameOptions` → `onGameStart` (clamped 1..100). *Multiplayer note:* leaderboard rows and checkpoints are per-name; anyone joining a friend's high-level room unlocks up to that level locally — casual by design.

## 10. Controls & audio

Desktop: hold A/D or ←/→ to move, mouse-follow steering, hold left-click / Space to fire, right-click / M for missile. Mobile: a viewport-fixed analog joystick (auto-fires while engaged) + a TÊN LỬA button; the canvas is a responsive, DPR-aware buffer that fills the viewport (see §12), zoom locked. Audio: vendored **ZzFX** (MIT, procedural, no asset files) via a `SoundManager` with MUSIC/GUN/ENEMY/BOSS/UI channels + master. The ⚙ settings panel toggles those channels plus the §12 client prefs (prediction, reduce-motion, show-hitbox); all prefs persist per tab in sessionStorage; audio unlocks on first gesture.

## 11. Artifacts

| Artifact | Path |
|---|---|
| Types + schema | `packages/shared-types/src/games/chicken-invaders.ts`, `src/schemas/chicken-invaders.ts` |
| Engine + campaign + weapons | `packages/games/chicken-invaders/src/{engine,campaign,weapons}.ts` |
| Client (render + input + sound) | `packages/games/chicken-invaders/src/client.ts` |
| Wingman bot | `packages/games/chicken-invaders/src/bot.ts` |
| Manifest (balance/curves/weapons/sounds/sprites) | `packages/games/chicken-invaders/src/manifest.ts` |
| Reusable seams | `game-engine-sdk/src/progression.ts`, `game-client-sdk/src/{joystick,audio}`, `game-configs`/`server-runtime` gameOptions + stats |
| Tests | `packages/games/chicken-invaders/test/`, `packages/game-simulator/test/simulate.test.ts` |

Golden hash is re-pinned on every behavior change (history in `test/engine.test.ts`); the 10k-tick simulator run must stay deterministic.

## 12. Client polish (ROADMAP 4B+) — CLIENT-ONLY, engine untouched

All of this lives in the client/shell (`GameShell.tsx`, `game-client-sdk`, `src/client.ts`, `src/predict.ts`). It reads only interpolated snapshots + the rAF clock and writes nothing to engine state, so the golden hash and 10k-tick simulator are **unchanged**. eslint bans `Math.sin/cos/tan/atan2/random` package-wide (not just in engines), so the client effects use the core-math `PRNG` + a hardcoded unit-vector table instead.

- **Responsive / DPR canvas.** The former fixed 800×600 buffer is now sized to the displayed box × `min(devicePixelRatio, 2)` (longest side ≤ 2600), contain-fitting the 80×50 field aspect (whole field visible — the old fit-by-height clipped ~80px/side). The camera + renderer + sprites are rebuilt on resize/rotation/DPR change; sprites re-pre-render at a font ∝ the camera scale. Opt-in per game via `ClientGameModule.responsiveCanvas` + `spriteScale(camera)` — the other four games keep the fixed buffer (a `display:contents` wrapper keeps the `<canvas>` element stable so its 2D context never detaches).
- **Client-side prediction.** The local ship is advanced against the wall clock from the player's own intent (`predict.ts` `advancePredicted`, a fractional-tick generalization of the engine step — unit-tested bit-identical at `dtTicks=1`), then reconciled toward the authoritative x on each STATE (hard-snap on respawn/teleport/large divergence/tab-resume, else a gentle lerp outside a deadband). 0-latency input with no engine, tick, or bandwidth change. Remote ships keep interpolation.
- **Juice / game-feel.** Immediate-mode effects from the prev/target diff: screen shake (one `ctx` translate around the world layer) on player-hit / boss entry / boss-HP-bucket lost; ASCII explosion particles + floating "+score" on kills; a cosmetic combo/style meter (real score stays server-side); full-screen hit/boss flash; muzzle flash. SFX reuse the existing `manifest.sounds`.
- **Client prefs (`RenderContext.clientPrefs`, sessionStorage `asciigame:clientprefs`).** ⚙-panel toggles: **prediction** on/off; **reduce-motion** (seeded from the OS `prefers-reduced-motion`; gates the juice layer + haptics); **show-hitbox** (draws the ship's collision radius). Mobile **haptics** (`navigator.vibrate`, feature-detected) on player-hit / boss entry.

## 13. Difficulty presets — Dễ / Thường / Khó (ROADMAP 4B++) — engine, golden-safe by design

A per-room preset chosen at create time. It threads through the **existing** option seam — no new transport, no engine reconstruction path: lobby `create-room` validates `options.difficulty` (`validateDifficulty`, gated on `GameConfig.supportsDifficulty`), stores it in the room's one `gameOptions` JSON field, and the server rebuilds `RoomInitConfig.gameOptions` from Redis on every (re)load — identical to `startLevel`. The engine reads `gameOptions.difficulty ?? 'NORMAL'`; difficulty is therefore *config-resident*, and `reduce` stays a pure function of `(state, inputs, config)` — the golden round-trip re-supplies it via config just like `balance`.

**Golden-safety (the crux).** Each preset is a small set of integer multipliers (`DIFFICULTY` in `engine.ts`):

| Knob | Applied at | EASY | NORMAL | HARD |
|---|---|---|---|---|
| enemy durability ‰ | folded into `wave.hpScalePermille` at `spawnLevel` (scales grunts/kinds/escorts/bosses) | 650 | **1000** | 1450 |
| formation egg rate ‰ | `layFormationEggs` (roll drawn first, then compared to the scaled rate ⇒ RNG order fixed) | 600 | **1000** | 1450 |
| boss reload ‰ | `bossReload()` wrapping every `bossCooldown(...)` | 1400 | **1000** | 700 |
| starting lives Δ | `onPlayerJoin`, clamped to `[1, livesMax]` | +1 | **0** | −1 |

At **NORMAL** every knob is an exact no-op: `mulPermille(x, 1000) === x` and lives Δ0, so a NORMAL room reproduces the original code path **byte-for-byte**. The serialized state is identical ⇒ the golden hash (`1919520767`) and 10k-tick simulator hold **without a re-pin**, and no new field is added to state (preferred over a stored `difficultyPermille`). EASY/HARD get their own pinned golden variants (`3283756408` / `3026663339`) proving each is independently deterministic (double-run + snapshot round-trip) and diverges from NORMAL. Verified live: the HUD shows 4 lives on EASY vs 2 on HARD, and HARD visibly rains more eggs. The lobby shows a Dễ/Thường/Khó selector (`data-testid=difficulty-{EASY,NORMAL,HARD}`); THƯỜNG is the default and stores nothing.

## 14. Daily / weekly seed challenge (ROADMAP 4B++) — server/lobby, engine unchanged

Everyone who plays the day's/week's challenge gets **one shared seed** → the same enemy/drop/PRNG sequence, so scores are directly comparable. The engine reducer is untouched (the seed is already an input, F-32): the win comes entirely from *choosing* the seed deterministically instead of at random.

- **Capability + option.** `GameConfig.supportsChallenge` gates it; `GameRoomOptions.challenge` (`'DAILY' | 'WEEKLY'`) is validated by `validateChallenge`. A challenge room **overrides** startLevel/difficulty (forced to level 1 / NORMAL) so the field is even — those payload options are intentionally ignored.
- **Seed derivation (lobby, at create time).** `deriveChallengeSeed(challenge, now)` = FNV-1a over the period stamp from `periodStamps()` (the VN-local `YYYY-MM-DD` for DAILY, ISO `YYYY-Www` for WEEKLY), mapped to the same `[1, 2147483646]` range as a random seed, and stored as the room's `seed`. Two rooms created the same day (DAILY) / week (WEEKLY) therefore share a seed; a new day/week rolls it over. Wall-clock is legitimate here — this is lobby coordination state, not engine state. `manifest.seedPolicy` stays `RANDOM_PER_ROOM` (daily is a per-room opt-in computed server-side), so docgen is unaffected.
- **Dedicated leaderboard.** On FINISH the run is recorded to the normal day/week/month boards **and** — when the room is a challenge — to a dedicated board (`StatsKeys.challenge(gameId, kind, stamp)`, keyed by the matching period stamp) so the shared-seed field ranks only against itself, not against random-seed runs. The lobby GET `/api/leaderboard?...&challenge=DAILY|WEEKLY` reads it; the lobby shows a create selector (`data-testid=challenge-{OFF,DAILY,WEEKLY}`) and a board toggle (`lb-challenge-toggle`). Determinism verified live: two same-day rooms got identical seeds (weekly differs), normal rooms stayed random.

## 15. Match replay (ROADMAP 4B++) — server records inputs, client re-simulates

A finished match replays from **seed + config + the ordered input log** — no per-frame state is stored (determinism, F-32). The win is that the *same* deterministic engine re-runs the recorded inputs, so a replay is pixel-identical to live for free.

- **Record (server, `Room`).** `GameConfig.supportsReplay` turns on a recorder that funnels **every** `engine.update` through one `applyUpdate(inputs, tick, step)` — so no call site (SYS applies, realtime steps) is missed. Each `ReplayFrame` is `{ t: tick, i?: inputs, s?: 1 }` (`s` = a realtime step, the render frames; `i` omitted when empty). Recording is skipped for a restored snapshot (partial history) and bounded at `MAX_REPLAY_FRAMES` (~6.7 min @30 Hz), flagging `truncated`. On FINISH the log + `{seed, gameOptions, finalTick}` is persisted via `RoomStore.saveReplay` (Redis, TTL).
- **Retrieve.** Lobby GET `/api/replay?gameId=…&roomId=…` returns the recording (gameId travels in the URL because the key is `(gameId, roomId)`-scoped and the room may be gone).
- **Playback (client, `/replay/<roomCode>`).** `replayStates(createEngine, config, frames)` (engine SDK) rebuilds config from the manifest + stored seed/options, `initialize()`s a fresh engine, feeds each frame's `(inputs, tick)` in order, and snapshots the state after every `s` frame — the states a live client rendered. `ReplayPlayer` then drives the game's own `renderFrame` from that array (prev/target/tLerp), reusing the exact render primitives GameShell uses but decoupled from the WebSocket. Juice is disabled (reduce-motion) so scrubbing backward can't misread the prev→target diff as deaths; prediction is off (no local input). Transport = play/pause, scrub, 0.5–4× speed. The finished panel links to it (`data-testid=watch-replay`).
- **Verified:** the engine is client-importable (no server-only deps); `replayStates` reproduces a driven game's final state byte-for-byte; a real HARD match was recorded (575 frames), persisted, and re-simulated in-browser identical to live.

## 16. Ghost-race pace overlay (ROADMAP 4B++) — composes §14 + §15, client-only

In a live daily/weekly challenge game, a translucent purple **ghost ship** replays the day's/week's record run alongside you, with a live "KỶ LỤC ⟨score⟩ ▲/▼" pace readout. It is a **time-trial pacer** — *where the record holder's ship was, and their score, at each tick* — **not** a same-enemies race: the engine's world RNG is gameplay-coupled (per-chicken egg rolls, kill drops, level patterns) and aimed eggs track live player positions, so a shared seed does **not** reproduce the same wave/bullet sequence once the two runs diverge. So the overlay deliberately claims only "pace", and the HUD copy avoids any fair-race framing.

- **Best-run tracking (server).** On a challenge room's FINISH, `recordResults` ranks the run for the ghost by ZADD-GT'ing its `roomId` (member) with its top **human** score into `StatsKeys.challengeBest(gameId, kind, stamp)` — a period-TTL'd ZSET distinct from the per-name `challenge` board. The top member's replay is the ghost. Challenge replays are persisted with the **period** TTL (8 days for WEEKLY) so the pointer never outlives its blob.
- **Retrieve (lobby).** GET `/api/challenge-ghost?gameId=…&challenge=DAILY|WEEKLY` walks the best-run ZSET top-down to the first `roomId` whose replay still exists (robust to eviction) and returns that `ReplayRecording`; 404 when there's no ghost yet. The game shell learns it is a challenge room from `GET /api/rooms/:code` (`publicRoomView` now surfaces `challenge`) — no wire-protocol change.
- **Overlay (client).** In a challenge room GameShell fetches the ghost replay **deferred to idle** (never blocking the live connect/first paint), re-simulates it with `replayStates`, and hands the states to the game's `extractGhostTrack` — which resolves ONE stable ghost identity (the top-scoring **human** seat of the final frame, so a co-op teammate's mid-run `SYS_LEAVE` reshuffling `players[]` can't make the ghost jump, and bots are never drawn) and projects a compact `{x, score, alive}` per realtime step. The shell keeps only that array (discards the states) and each frame interpolates the ghost's `x` between the two recorded ticks the live sample straddles, reusing the SAME `prev/target/tLerp` as the live ships (so the ghost glides in lockstep, never leads or stutters). The ghost is hidden before `PLAYING`, once the live game outlives the record, and while the record ship is dead (its frozen score still shows). `RenderContext.ghost` + `ClientGameModule.extractGhostTrack` are optional seams — only chicken opts in; the engine is untouched, so the golden hash holds.
- **Verified:** live — a seeded record run (score 950) renders as a sweeping purple ghost with a "KỶ LỤC" label + top-right pace score in a same-seed daily room; a non-challenge room draws no ghost; 0 console errors. Unit — `extractGhostTrack` picks the top human (skips bots), keeps a dead ghost's frozen score, returns none when no human; `saveChallengeBest` GT semantics; a challenge FINISH ranks the run + persists its replay. An adversarial pre-code design review + a post-code review hardened the edge cases: absent-step carry-forward (no ghost streaking in from x=0 or score flicker on a mid-run leave/join), a realtime-only gate, an idle-cancelled unmount, a frame-count cap on the re-sim, and an atomic best-run write.
- **Known limitations (accepted).** (1) The ghost re-sims under the CLIENT's current `balance`, not the balance the record was captured under — as with the §15 `/replay` viewer, a balance change within the replay TTL would make the pace ghost diverge (the recording carries no balance/engine version). (2) A run spanning a day/week rollover is binned by FINISH-time period while carrying its CREATE-time seed, so a boundary-crossing run can land on the next period's ghost board with the prior seed. Both are rare and, given this is a cosmetic pace ghost (§16 already disclaims same-enemies), low-impact; a correct fix (version-stamping recordings / threading the create-time challenge stamp) is deferred.
