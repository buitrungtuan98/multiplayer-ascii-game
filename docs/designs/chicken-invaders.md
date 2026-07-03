# Game Design — Chicken Invaders (ASCII)

| | |
|---|---|
| **Status** | **Implemented** (2026-07-03, [ROADMAP.md](../ROADMAP.md) 2c) — built with `pnpm new-game` exactly as §6 demanded: one folder + scaffolder-inserted registry lines, zero new server code, ~1.1k LoC (on budget). Deltas: types live at `shared-types/src/games/chicken-invaders.ts` (subpath export); state field names differ slightly (see the package); drops/missiles per §3. The framework acceptance test **passed**. |
| **Purpose** | Besides being a game: the framework's **acceptance test** — it must require ~1 folder + registry lines and zero new server code (§4) |
| **Pattern** | This document establishes the per-game design-doc template (`docs/designs/<gameId>.md`) for future titles |

A Chicken Invaders–style fixed-shooter: ships at the bottom, formations of chickens sweeping above, eggs falling, food and power-ups dropping, a boss every few waves. Co-op 1–4 players; single-player = 1 human + optional wingman bots ([BOTS.md §2.4](../BOTS.md)).

## 1. Registry entry

| Field | Value |
|---|---|
| `gameId` | `chicken-invaders` |
| `gameType` | `LOCKSTEP_REALTIME`, `tickRateHz: 30` |
| `maxPlayers` / `minPlayersToStart` | 4 / 1 |
| `mapDimensions` | `{ x: 80000, y: 50000 }` (80×50 cells, fixed-point ×1000) |
| `seedPolicy` | `RANDOM_PER_ROOM` |
| `persistence` | `EPHEMERAL` |
| `botSupport` | `maxBots: 3`, profiles EASY→INSANE (wingman) |

## 2. State (`packages/shared-types/src/chicken-invaders.ts`)

Extends `BaseGameState` (`phase`, `seats`, `rngState`, `tick`):

```ts
players:     { playerId: string; x: number; lives: number; score: number;
               weaponLevel: 1|2|3|4; missiles: number;
               fireCooldown: number; respawnTimer: number }[];   // ship y is fixed near bottom
wave:        { index: number; patternId: number; originX: number; originY: number;
               phaseTick: number; chickens: { id: number; slotCol: number;
               slotRow: number; hp: number }[] };
boss:        { hp: number; maxHp: number; x: number; y: number; phase: number } | null;
playerShots: { id: number; x: number; y: number; vx: number; vy: number; dmg: number }[];
eggs:        { id: number; x: number; y: number; vy: number }[];
drops:       { id: number; x: number; y: number; vy: number; kind: 'GIFT'|'FOOD'|'MISSILE' }[];
nextEntityId: number;
```

**Key design decision — chicken positions are derived, not stored:** `pos(chicken) = formationOrigin(patternId, phaseTick) + slotOffset(slotCol, slotRow)`. Pattern functions are pure integer functions in the engine:

- **SWAY** — triangle-wave x-oscillation + slow descent;
- **WHEEL** — circular orbit from a precomputed integer sin/cos table (no `Math.sin` — determinism policy §3);
- **DIVE** — a PRNG-selected chicken leaves formation on a scripted arc and returns.

This keeps serialized state tiny (a formation is one origin + per-chicken hp) and formations perfectly deterministic. Egg-laying: each tick, each chicken rolls the in-state PRNG against `eggRatePermille(waveIndex)`.

## 3. Inputs and rules

```ts
type ChickenInput = { playerId: string } & (
  | { type: 'MOVE'; dx: -1 | 0 | 1 }        // applies shipSpeedFixed that tick, clamped to map
  | { type: 'FIRE' }                        // 1/2/3/5 shots by weaponLevel, if fireCooldown === 0
  | { type: 'USE_MISSILE' }                 // clears all eggs + missileDamage to everything on screen
);
```

- Chicken death → score + PRNG drop roll (GIFT = weapon level up; FOOD = score; MISSILE = +1 missile).
- Egg hits ship → lose a life, drop weapon level one step, `respawnTimer` with brief invulnerability.
- Wave cleared → `wave.index + 1`, new pattern, scaled hp/egg rate; every `bossEveryNWaves` waves a boss replaces the formation.
- **Win/lose:** endless waves; per-player `lives`; shared defeat when all players are out — score is the outcome metric. Works day one in single-player (1 human + wingman bots).

## 4. Balance sheet (typed `ChickenBalance`, delivered via `RoomInitConfig.balance`)

`shipSpeedFixed: 1500` · `fireCooldownTicks: [8,7,6,5]` (by weapon level) · `chickenBaseHp: 2000` · `chickenHpPerWave: 500` · `eggRatePermilleBase: 3` (+1/wave, cap 15) · `eggFallSpeed: 800` · `dropRatesPermille: {gift: 120, food: 300, missile: 40}` · `bossEveryNWaves: 5` · `bossHp: 60000 + 20000×bossIndex` · `livesStart: 3` · `respawnTicks: 60` · `scoreTable: {chicken: 100, boss: 5000, food: 50}` · `wavePatterns: [...]`.

## 5. Sprites (data-driven `SpriteManifest`)

Ship `/-A-\` · chicken (2 rows) `('>` / `//\` with 2 animation frames · egg `o` · shot `|` · missile `!` · drumstick `&` · gift `?` · boss = 5×3 block of `@`/`W`. Colors from the existing ui-ascii palette.

## 6. The minimal-boilerplate proof

Every artifact the framework requires, with LoC estimates:

| Artifact | Path | est. LoC |
|---|---|---|
| Types | `packages/shared-types/src/chicken-invaders.ts` (+1 export line) | 80 |
| Engine (`initState`/`onPlayerJoin`/`reduce`/`isGameOver` + pattern fns) | `packages/games/chicken-invaders/src/engine.ts` | 450 |
| Wingman bot | `packages/games/chicken-invaders/src/bot.ts` | 120 |
| Tests (golden + wave-pattern units) | `packages/games/chicken-invaders/test/` | 120 |
| Manifest (config + profiles + sprites + docs meta) | `packages/games/chicken-invaders/src/manifest.ts` | 70 |
| Registry wiring (4 anchor lines + compose service — inserted by `pnpm new-game`) | various | 10 |
| Client module (render + input map + HUD) | `packages/games/chicken-invaders/src/client.ts` | 250 |

**≈ 1,100 LoC total, zero new server code, zero new infrastructure.** The generic runtime, seats, bots-in-loop, interpolation, docgen entry, and simulator all come for free. If building this game requires touching anything outside its folder besides the scaffolder-inserted registry lines, that is a framework defect — file it as such.
