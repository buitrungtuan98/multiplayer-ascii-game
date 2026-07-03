// Age of Empires 1 on the engine SDK (replaces the legacy ./aoe types at cutover).

import type { BaseGameState, Entity } from "../engine";

/** Balance values match the pre-port engine behavior — making config finally truthful
 *  (F-33): these are the literals from game-logic-aoe, not the old registry's
 *  aspirational numbers. */
export interface AoeBalance {
  villagerCount: number;    // 3 per JOIN
  villagerHp: number;       // 25
  townCenterHp: number;     // 600
  treeCount: number;        // 20
  treeHp: number;           // 50
  treeWood: number;         // 100 (legacy `resources` per tree — gathering is ROADMAP 2d)
  startWood: number;        // 200
  startFood: number;        // 200
  moveSpeedFixed: number;   // 150 (= FixedPoint.fromFloat(0.15) per tick at 15 Hz)
}

export type AoeEntityKind = 'TOWN_CENTER' | 'VILLAGER' | 'TREE' | 'CLUBMAN';

export interface AoeStateV2 extends BaseGameState {
  entities: Entity<AoeEntityKind, 'IDLE' | 'MOVE' | 'GATHER'>[];
  resources: Record<string, { wood: number; food: number }>;
  nextEntityId: number;
}

export type AoeClientInput = {
  type: 'MOVE_ENTITY';
  playerId: string;
  entityId: string;
  targetX: number;
  targetY: number;
};
