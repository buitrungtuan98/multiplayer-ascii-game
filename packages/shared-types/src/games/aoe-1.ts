// Age of Empires 1 on the engine SDK (replaces the legacy ./aoe types at cutover).

import type { BaseGameState, Entity } from "../engine";

export interface AoeBalance {
  villagerCount: number;      // 3 per JOIN
  villagerHp: number;         // 25
  townCenterHp: number;       // 600
  treeCount: number;          // 20
  treeWood: number;           // wood stored per tree (tree "hp" = remaining wood)
  startWood: number;          // 200
  startFood: number;          // 200
  moveSpeedFixed: number;     // 150 per tick at 15 Hz
  // --- economy (ROADMAP 2d) ---
  gatherIntervalTicks: number;   // chop cadence (15 ≈ 1/s)
  gatherAmount: number;          // wood per chop (5)
  gatherRangeFixed: number;      // how close a villager must stand (800)
  villagerCostFood: number;      // 50 (food is finite ⇒ caps villager count)
  clubmanCostFood: number;       // 0  (the army runs on renewable wood)
  clubmanCostWood: number;       // 40
  villagerBuildTicks: number;    // 60 (4 s)
  clubmanBuildTicks: number;     // 90 (6 s)
  tcSpawnOffsetFixed: number;    // trained units appear here relative to the TC
  // --- combat (ROADMAP 2d) ---
  clubmanHp: number;             // 50
  clubmanDamage: number;         // 5 per strike
  villagerDamage: number;        // 2 per strike (they fight, badly)
  attackRangeFixed: number;      // 900
  attackCooldownTicks: number;   // strike cadence (15 ≈ 1/s)
  // --- bot thresholds (BOTS.md §2.3: data, not code; indexed by strategyTier 0..3) ---
  botVillagerTargetByTier: number[];
  botArmyTargetByTier: number[];
  botAttackTickByTier: number[];
}

export type AoeEntityKind = 'TOWN_CENTER' | 'VILLAGER' | 'TREE' | 'CLUBMAN';
export type AoeEntityState = 'IDLE' | 'MOVE' | 'GATHER' | 'ATTACK';

/** targetId carries the gather/attack target (the shared Entity's targetX/Y are the
 *  walking destination, refreshed from the target each tick while chasing). */
export type AoeEntity = Entity<AoeEntityKind, AoeEntityState> & { targetId?: string };

export interface AoeStateV2 extends BaseGameState {
  entities: AoeEntity[];
  resources: Record<string, { wood: number; food: number }>;
  /** One TC production slot per player: what's building and when it pops. */
  production: Record<string, { unit: 'VILLAGER' | 'CLUBMAN'; readyAtTick: number } | null>;
  eliminated: string[];       // players whose Town Center fell (seats remain: spectate)
  winnerId: string | null;    // set when only one player stands (needs ≥ 2 seated)
  nextEntityId: number;
}

export type AoeClientInput = { playerId: string } & (
  | { type: 'MOVE_ENTITY'; entityId: string; targetX: number; targetY: number }
  | { type: 'GATHER'; entityId: string; resourceId: string }     // villager → tree
  | { type: 'ATTACK_ENTITY'; entityId: string; targetId: string }
  | { type: 'TRAIN'; unit: 'VILLAGER' | 'CLUBMAN' }
);
