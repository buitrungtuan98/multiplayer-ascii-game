// StarCraft on the engine SDK (replaces the legacy ./starcraft types at cutover).

import type { BaseGameState, Entity } from "../engine";

/** Balance values match the pre-port engine behavior — the legacy engine hardcoded
 *  all of these (SPEED = fromFloat(0.2) = 200, FLY_SPEED = fromFloat(0.4) = 400). */
export interface ScBalance {
  startMinerals: number;     // 50
  baseHp: number;            // 1500
  marineCount: number;       // 2 marines per player spawn
  marineHp: number;          // 40
  mutaliskHp: number;        // 120
  groundSpeedFixed: number;  // 200 per tick (~3 tiles/s at 15 Hz)
  flySpeedFixed: number;     // 400 per tick (MUTALISK)
}

export type ScEntityKind = 'BASE' | 'MARINE' | 'MUTALISK';

export interface ScStateV2 extends BaseGameState {
  entities: Entity<ScEntityKind, 'IDLE' | 'MOVE'>[];
  /** playerId → mineral count (legacy kept this on its players array). */
  minerals: Record<string, number>;
  nextEntityId: number;
}

export type ScClientInput = {
  type: 'MOVE_ENTITY';
  playerId: string;
  entityId: string;
  targetX: number;  // fixed-point (×1000)
  targetY: number;  // fixed-point (×1000)
};
