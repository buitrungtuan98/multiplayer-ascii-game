// Zombie Invasion on the engine SDK (replaces the legacy ./zombie types at cutover).

import type { BaseGameState, Entity } from "../engine";

/** Balance values match the pre-port engine behavior — making config finally truthful
 *  (F-33): the old registry's aspirational 5000 cap never reached the engine. */
export interface ZombieBalance {
  maxZombies: number;             // 500
  heroMoveSpeedFixed: number;     // 1500 per MOVE input
  zombieMoveSpeedFixed: number;   // 2000 ×(dir/1000) per tick
  spawnIntervalTicks: number;     // 30 (≈1 s at 30 Hz)
  heroHp: number;                 // 100
  zombieHp: number;               // 20
  heroSpawnFixed: { x: number; y: number };  // (50000, 50000)
}

export type ZombieEntityKind = 'HERO' | 'ZOMBIE';

export interface ZombieStateV2 extends BaseGameState {
  entities: Entity<ZombieEntityKind, 'IDLE' | 'WALK'>[];
  wave: number;
  score: number;
  nextEntityId: number;
}

export type ZombieClientInput = {
  type: 'MOVE';
  playerId: string;
  dirX: -1 | 0 | 1;
  dirY: -1 | 0 | 1;
};
