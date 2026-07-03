// Zombie Invasion on the engine SDK (replaces the legacy ./zombie types at cutover).

import type { BaseGameState, Entity } from "../engine";

export interface ZombieBalance {
  maxZombies: number;             // hard cap on live zombies (500)
  heroMoveSpeedFixed: number;     // 1500 per MOVE input
  zombieMoveSpeedFixed: number;   // 2000 ×(dir/1000) per tick
  spawnIntervalTicks: number;     // cadence between spawns while a wave is filling
  heroHp: number;                 // 100
  zombieHp: number;               // wave-1 zombie hp (20)
  heroSpawnFixed: { x: number; y: number };  // (50000, 50000)
  // --- combat (ROADMAP 2b) ---
  shootRangeFixed: number;        // max hero→zombie distance for a hit (30000)
  shootDamage: number;            // hp per hit (10 ⇒ 2 shots at wave 1)
  shootCooldownTicks: number;     // ticks between shots per hero (10 ≈ 3/s at 30 Hz)
  aimRadiusFixed: number;         // shot snaps to the nearest zombie within this of the aim point
  zombieContactDamage: number;    // hp per contact hit (5)
  zombieAttackIntervalTicks: number; // contact-damage cadence (15 ≈ 2/s)
  contactRangeFixed: number;      // zombie reach (2500)
  // --- waves (ROADMAP 2b) ---
  baseWaveCount: number;          // zombies in wave 1 (8)
  waveCountGrowth: number;        // +zombies per wave (4)
  waveHpGrowth: number;           // +hp per wave (10)
  waveGraceTicks: number;         // breather between waves (90 ≈ 3 s)
  zombieKillScore: number;        // score per kill (10)
}

export type ZombieEntityKind = 'HERO' | 'ZOMBIE';
export type ZombieEntityState = 'IDLE' | 'WALK' | 'DEAD';

/** Transient tracer for the client (one tick's shots; replaced every tick). */
export interface ZombieShot {
  fromId: string;
  x1: number; y1: number;   // muzzle (hero) — fixed-point
  x2: number; y2: number;   // impact / aim point — fixed-point
  hitId: string | null;     // zombie hit, if any
}

export interface ZombieStateV2 extends BaseGameState {
  entities: Entity<ZombieEntityKind, ZombieEntityState>[];
  wave: number;
  score: number;             // team score
  nextEntityId: number;
  spawnedThisWave: number;
  /** 0 = fighting/spawning; otherwise the tick at which the next wave begins. */
  graceUntilTick: number;
  kills: Record<string, number>;
  /** Ticks (per hero id) before which SHOOT is ignored. */
  cooldownUntil: Record<string, number>;
  shots: ZombieShot[];
}

export type ZombieClientInput =
  | {
      type: 'MOVE';
      playerId: string;
      dirX: -1 | 0 | 1;
      dirY: -1 | 0 | 1;
    }
  | {
      type: 'SHOOT';
      playerId: string;
      targetX: number;   // fixed-point world coords
      targetY: number;
    };
