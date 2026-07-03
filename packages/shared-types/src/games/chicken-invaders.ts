// Chicken Invaders (docs/designs/chicken-invaders.md): fixed-shooter — ships at the
// bottom, chicken formations sweeping above, eggs falling, drops, a boss every N waves.
// Key decision (§2): chicken positions are DERIVED (origin + slot offset via pure
// pattern functions), never stored — serialized state stays tiny.

import type { BaseGameState } from "../engine";

export interface ChickenInvadersBalance {
  shipSpeedFixed: number;          // 1500 per MOVE input
  shipYFixed: number;              // ships fly on a fixed row near the bottom
  shipHitRadiusFixed: number;      // egg→ship collision radius
  fireCooldownTicks: number[];     // by weapon level [L1..L4]
  shotSpeedFixed: number;          // upward per tick
  shotDamage: number;              // per shot
  shotHitRadiusFixed: number;      // shot→chicken collision radius
  chickenBaseHp: number;
  chickenHpPerWave: number;
  formationCols: number;
  formationRows: number;
  slotSpacingXFixed: number;
  slotSpacingYFixed: number;
  swayAmplitudeFixed: number;      // SWAY pattern triangle-wave amplitude
  swayPeriodTicks: number;
  descentPerTickFixed: number;     // slow formation descent
  descentMaxFixed: number;         // formations never reach the ships
  wheelRadiusFixed: number;        // WHEEL pattern orbit radius
  wheelPeriodTicks: number;
  divePeriodTicks: number;         // DIVE pattern: one dive per period
  diveDepthFixed: number;
  eggRatePermilleBase: number;     // per chicken per tick
  eggRatePermillePerWave: number;
  eggRatePermilleCap: number;
  eggFallSpeedFixed: number;
  dropRatesPermille: { gift: number; food: number; missile: number }; // on chicken kill
  dropFallSpeedFixed: number;
  dropPickupRadiusFixed: number;
  missileDamage: number;           // USE_MISSILE: to every chicken + boss
  bossEveryNWaves: number;
  bossBaseHp: number;
  bossHpPerBoss: number;
  bossYFixed: number;
  bossSpeedFixed: number;          // side-to-side sweep
  bossHitRadiusFixed: number;
  bossEggRatePermille: number;
  livesStart: number;
  respawnTicks: number;            // invulnerable + guns-cold after losing a life
  waveGraceTicks: number;
  scoreTable: { chicken: number; boss: number; food: number };
}

export interface ChickenPlayer {
  playerId: string;
  x: number;                 // fixed-point; y is balance.shipYFixed
  lives: number;
  score: number;
  weaponLevel: 1 | 2 | 3 | 4;
  missiles: number;
  fireCooldownUntil: number; // tick
  respawnUntil: number;      // tick; while in the future: invulnerable, guns cold
}

export interface ChickenSlot {
  id: number;
  slotCol: number;
  slotRow: number;
  hp: number;
}

/** Pattern ids: 0 SWAY · 1 WHEEL · 2 DIVE (docs/designs §2). */
export interface ChickenWave {
  index: number;             // 1-based
  patternId: number;
  phaseTick: number;         // ticks since the wave spawned
  chickens: ChickenSlot[];
  diveChickenId: number;     // DIVE: which chicken is off-formation (-1 = none)
  graceUntilTick: number;    // 0 = fighting; else next wave starts at this tick
}

export interface ChickenBoss {
  hp: number;
  maxHp: number;
  x: number;
  y: number;
  phase: number;             // sweep phase tick
}

export interface ChickenShot { id: number; ownerId: string; x: number; y: number; dmg: number }
export interface ChickenEgg { id: number; x: number; y: number }
export interface ChickenDrop { id: number; x: number; y: number; kind: 'GIFT' | 'FOOD' | 'MISSILE' }

export interface ChickenInvadersStateV2 extends BaseGameState {
  players: ChickenPlayer[];
  wave: ChickenWave;
  boss: ChickenBoss | null;
  playerShots: ChickenShot[];
  eggs: ChickenEgg[];
  drops: ChickenDrop[];
  nextEntityId: number;
}

export type ChickenInvadersClientInput = { playerId: string } & (
  | { type: 'MOVE'; dx: -1 | 0 | 1 }
  | { type: 'FIRE' }
  | { type: 'USE_MISSILE' }
);
