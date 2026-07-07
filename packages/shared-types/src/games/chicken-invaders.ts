// ASCII Shooter (gameId chicken-invaders, docs/designs/chicken-invaders.md):
// fixed-shooter — ships at the bottom, alien formations sweeping above, eggs
// falling, drops, segmented bosses, a 100-level campaign (ROADMAP 4B).
// Key decision (§2): enemy positions are DERIVED (origin + slot offset via pure
// pattern functions), never stored — serialized state stays tiny.
// V3 (4B-5): held-state inputs, weapon types + overheat, shields/food, campaign
// wave modes, segmented bosses, meteors, and an explicit outcome.
// Serialization rule: optional fields are OMITTED, never written as undefined
// (canonicalSerialize drops undefined); readers use `?? default`.

import type { BaseGameState } from "../engine";

export const WEAPONS = ['BLASTER', 'SPREAD', 'LASER', 'TESLA'] as const;
export type WeaponType = typeof WEAPONS[number];

/** Campaign screen modes (4B-6). Bonus rounds end on a timer (wave.endTick). */
export type ChickenWaveMode = 'FORMATION' | 'MINI_BOSS' | 'MAIN_BOSS' | 'BONUS_METEOR' | 'BONUS_GIFT';

/** Per-kind tuning (index = kind id, see ChickenSlot.k). */
export interface ChickenKind {
  hpPermille: number;      // × the level base hp
  firePermille: number;    // × the level egg rate
  score: number;           // kill score
  aimedVxMaxFixed?: number; // SHOOTER: aimed-egg horizontal speed cap
}

/** One weapon's per-level tuning (arrays indexed by level−1) + firing model
 *  (ROADMAP 4B-7). damage/cooldown/heat are always present; the rest are used by
 *  the weapon whose model needs them. */
export interface ChickenWeapon {
  damage: number[];        // per level
  cooldown: number[];      // ticks between shots, per level
  heatPerShot: number[];   // heat added per volley (permille of the 1000 gauge)
  pellets?: number[];      // BLASTER/SPREAD: shots per volley
  offsetStepFixed?: number; // BLASTER: x spacing between parallel pellets
  vxStepFixed?: number;    // SPREAD: horizontal fan step
  pierce?: number[];       // LASER: enemies pierced per level
  vyFixed?: number;        // LASER: upward speed (overrides shotSpeed)
  chain?: number[];        // TESLA: chain targets per level
  rangeFixed?: number;     // TESLA: target acquisition range
  chainRadiusFixed?: number; // TESLA: max hop distance
}

export interface ChickenInvadersBalance {
  shipSpeedFixed: number;          // 1500 per held tick / MOVE nudge
  shipYFixed: number;              // ships fly on a fixed row near the bottom
  shipHitRadiusFixed: number;      // egg→ship collision radius
  fireCooldownTicks: number[];     // by weapon level [L1..L4]
  shotSpeedFixed: number;          // upward per tick
  shotDamage: number;              // per shot
  shotHitRadiusFixed: number;      // shot→chicken collision radius
  chickenBaseHp: number;           // level-1 GRUNT hp; scaled by hpCurve
  chickenHpPerWave: number;        // legacy; superseded by hpCurve (kept for tuning refs)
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
  eggFallSpeedFixed: number;
  dropRatesPermille: { gift: number; food: number; missile: number }; // on chicken kill
  dropFallSpeedFixed: number;
  dropPickupRadiusFixed: number;
  missileDamage: number;           // USE_MISSILE: to every chicken + boss
  bossYFixed: number;
  bossHitRadiusFixed: number;
  shieldTicks: number;             // SHIELD pickup invulnerability (4B-7)
  foodPerMissile: number;          // FOOD accumulator threshold → +1 missile
  foodPerLife: number;             // FOOD accumulator threshold → +1 life
  livesMax: number;
  missilesMax: number;
  livesStart: number;
  respawnTicks: number;            // invulnerable + guns-cold after losing a life
  waveGraceTicks: number;
  scoreTable: { chicken: number; boss: number; food: number; miniBoss: number };

  // --- 100-level campaign (ROADMAP 4B-6) ---
  campaignLevels: number;                    // 100 (VICTORY on clearing this level)
  hpCurve: { linPermille: number; quadPermille: number };
  speedCurve: { linPermille: number; capPermille: number };
  rateCurve: { linPermille: number };
  minEnemyFireCooldownTicks: number;         // boss fire-rate floor (0.5 s = 15 @30 Hz)
  eggRateMicroBase: number;                  // per-million per chicken per tick (3000 = 3‰)
  eggRateMicroCap: number;                   // safety cap
  eggFallLevelCouplingPermille: number;      // how much egg speed follows the speed curve
  coopHpPerExtraPlayerPermille: number;      // +HP per extra living player (0 = off)
  enemyKinds: ChickenKind[];                 // index = kind id
  kindIntroLevels: { swarm: number; tank: number; diver: number; shooter: number; phantom: number };
  kindRampDivisors: { swarm: number; tank: number; diver: number; shooter: number; phantom: number };
  phantomVisibleTicks: number;               // PHANTOM: shown for N of the cycle...
  phantomHiddenTicks: number;                // ...then hidden for N (untargetable, no eggs)

  // --- bosses (segmented ASCII, ROADMAP 4B-6) ---
  miniBossEveryNLevels: number;              // 5
  mainBossEveryNLevels: number;              // 10
  miniBossHpMultPermille: number;            // 5000 = ×5 the level grunt hp
  mainBossHpMultPermille: number;            // 15000 = ×15
  miniBossFireBaseTicks: number;
  mainBossFireBaseTicks: number;
  mainBossBurstSize: number;                 // aimed-phase shots per burst
  mainBossBurstGapTicks: number;
  mainBossEnrageCooldownPermille: number;    // < 50% hp: cooldown × this (750 = 25% faster)
  mainBossEnrageSpeedPermille: number;       // < 50% hp: sweep speed × this
  mainBossSpreadCount: number;               // enraged spread egg count
  mainBossSpreadVxStepFixed: number;
  bossAimedVxMaxFixed: number;
  miniBossEscortRows: number;                // grunt rows accompanying a mini-boss
  bossSegCols: number;                       // segment grid (weak point + erosion)
  bossSegRows: number;
  bossErosionPermille: number;               // fraction of segments that erode by 0 hp (700 = 70%)
  bossWeakHitPermille: number;               // damage × when hitting the weak segment
  bossBodyHitPermille: number;               // damage × when hitting a normal segment

  // --- weapons & overheat (ROADMAP 4B-7) ---
  weapons: Record<WeaponType, ChickenWeapon>;
  heatCoolPerTick: number;                   // heat bled off per tick when not firing (permille)
  overheatLockTicks: number;                 // guns locked this long once heat hits 1000‰
  playerDamageLevelPermillePerLevel: number; // player damage × (1 + this‰ × (level−1))

  // --- bonus rounds (ROADMAP 4B-6) ---
  bonusDurationTicks: number;                // timer-ended (structural liveness)
  meteorSpawnBaseTicks: number;
  meteorHpPermille: number;                  // × level grunt hp
  meteorFallSpeedFixed: number;
  meteorHitRadiusFixed: number;
  meteorVxJitterFixed: number;
  meteorDropRatesPermille: { gift: number; food: number; missile: number };
  giftRainPeriodTicks: number;
  giftRainRatesPermille: { gift: number; food: number; missile: number; shield: number };
}

export interface ChickenPlayer {
  playerId: string;
  x: number;                 // fixed-point; y is balance.shipYFixed
  lives: number;
  score: number;
  weaponType: WeaponType;    // V3: current gun (BLASTER until 4B-7 lands variety)
  weaponLevel: 1 | 2 | 3 | 4;
  missiles: number;
  food: number;              // V3: cumulative counter (thresholds → missile/life)
  fireCooldownUntil: number; // tick
  respawnUntil: number;      // tick; while in the future: invulnerable, guns cold
  shieldUntil: number;       // V3: pickup invulnerability — guns stay HOT (≠ respawn)
  heat: number;              // V3: 0..1000‰ gun heat (4B-7 overheat)
  overheatUntil: number;     // V3: tick; guns locked while in the future
  heldDir: -1 | 0 | 1;       // V3: held movement (MOVE_DIR), applied every tick
  moveTargetX: number;       // V3: MOVE_TO target; -1 = none (never undefined)
  autoFire: boolean;         // V3: fire whenever the gun is ready (SET_AUTOFIRE)
}

export interface ChickenSlot {
  id: number;
  slotCol: number;
  slotRow: number;
  hp: number;
  /** V3: enemy kind id (0 GRUNT · 1 SWARM · 2 TANK · 3 DIVER · 4 SHOOTER · 5 PHANTOM). */
  k: number;
}

/** Pattern ids: 0 SWAY · 1 WHEEL · 2 DIVE (docs/designs §2). */
export interface ChickenWave {
  index: number;             // 1-based campaign level
  mode: ChickenWaveMode;     // V3
  patternId: number;
  phaseTick: number;         // ticks since the wave spawned
  speedPermille: number;     // V3: speedMult(level), stamped at spawn (scaled clock)
  hpScalePermille: number;   // V3: co-op HP scale, stamped at spawn
  chickens: ChickenSlot[];
  diveChickenId: number;     // DIVE: which chicken is off-formation (-1 = none)
  graceUntilTick: number;    // 0 = fighting; else next wave starts at this tick
  endTick: number;           // V3: bonus rounds auto-end at this tick (0 = n/a)
}

export interface ChickenBoss {
  kind: 'MINI' | 'MAIN';     // V3
  hp: number;
  maxHp: number;
  x: number;
  y: number;
  phase: number;             // sweep phase tick
  speedPermille: number;     // V3: scaled sweep clock
  nextFireTick: number;      // V3: explicit deterministic cooldown
  burstLeft: number;         // V3: MAIN aimed-burst counter
  /** V3: seeds the deterministic segment-destruction order and weak-point walk;
   *  derived from (room seed, level) at spawn — everything else about the body
   *  is a pure function of hp/maxHp + this seed (no per-segment state). */
  segSeed: number;
}

export interface ChickenShot {
  id: number;
  ownerId: string;
  x: number;
  y: number;
  dmg: number;
  vx?: number;               // V3 SPREAD (absent = 0)
  vy?: number;               // V3 LASER (absent = -shotSpeedFixed)
  pierceLeft?: number;       // V3 LASER (absent = 1)
  lastHitId?: number;        // V3: last entity damaged (prevents re-hit while overlapping)
}

export interface ChickenEgg {
  id: number;
  x: number;
  y: number;
  vx?: number;               // V3: aimed/spread enemy shots (absent = 0)
}

export interface ChickenDrop {
  id: number;
  x: number;
  y: number;
  kind: 'GIFT' | 'FOOD' | 'MISSILE' | 'SHIELD';
  weaponType?: WeaponType;   // V3: set iff kind === 'GIFT' (absent until 4B-7)
}

/** V3 bonus-round hazard: destructible faller (BONUS_METEOR only). */
export interface ChickenMeteor {
  id: number;
  x: number;
  y: number;
  hp: number;
  vx?: number;
}

export interface ChickenInvadersStateV3 extends BaseGameState {
  players: ChickenPlayer[];
  wave: ChickenWave;
  boss: ChickenBoss | null;
  playerShots: ChickenShot[];
  eggs: ChickenEgg[];
  drops: ChickenDrop[];
  meteors: ChickenMeteor[];  // V3: empty outside BONUS_METEOR
  /** V3: tesla arcs for the client to draw, rebuilt every tick (render data). */
  arcs: { x1: number; y1: number; x2: number; y2: number }[];
  /** V3: how the campaign ended; null while running. VICTORY wins a same-tick tie. */
  outcome: 'VICTORY' | 'DEFEAT' | null;
  nextEntityId: number;
}

export type ChickenInvadersClientInput = { playerId: string } & (
  /** Legacy single nudge (one shipSpeed step); kept one release for old bundles/bots. */
  | { type: 'MOVE'; dx: -1 | 0 | 1 }
  /** Held movement: engine applies shipSpeed every tick while dir ≠ 0; clears MOVE_TO. */
  | { type: 'MOVE_DIR'; dir: -1 | 0 | 1 }
  /** Mouse/drag-follow: walk toward x (clamped) at shipSpeed/tick until reached. */
  | { type: 'MOVE_TO'; x: number }
  | { type: 'FIRE' }
  /** Auto-fire whenever the gun is ready (cooldown/respawn/overheat still gate). */
  | { type: 'SET_AUTOFIRE'; on: boolean }
  | { type: 'USE_MISSILE' }
);
