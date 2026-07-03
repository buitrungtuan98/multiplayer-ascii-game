// AoE RTS bot (docs/BOTS.md §2.3): a three-state machine, all thresholds balance data.
//   ECONOMY — keep every owned villager chopping (nearest tree); TRAIN_VILLAGER while
//             below the tier's villager target and food allows.
//   ARMY    — TRAIN_CLUBMAN until the tier's army target.
//   ATTACK  — from the tier's attack tick: clubmen strike the nearest enemy unit,
//             else the enemy Town Center. Tier ≥ 2 retreats to the TC when its army
//             falls under ⅔ of the largest enemy army.
// Pure function of (state, tick, prng, profile); mistakes idle a decision tick.

import type {
  BotDifficulty, BotDifficultyProfile, DeterministicRng, IBotController,
  RoomInitConfig, Seat,
} from "@ascii-game/shared-types";
import type {
  AoeBalance, AoeClientInput, AoeEntity, AoeStateV2,
} from "@ascii-game/shared-types/games/aoe-1";
import { manifest } from "./manifest";

function dist2(a: AoeEntity, b: AoeEntity): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

function nearest(from: AoeEntity, candidates: AoeEntity[]): AoeEntity | undefined {
  let best: AoeEntity | undefined;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = dist2(from, c);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

export function createAoeBot(
  seat: Seat,
  difficulty: BotDifficulty,
  config: RoomInitConfig<AoeBalance>,
): IBotController<AoeStateV2, AoeClientInput> {
  const profile: BotDifficultyProfile =
    manifest.config.botSupport?.profiles[difficulty]
    ?? manifest.config.botSupport!.profiles.EASY!;
  const bal = config.balance;
  const tier = profile.strategyTier;
  const stagger = seat.seatId * 7;
  const me = seat.playerId;

  return {
    seatId: seat.seatId,
    playerId: me,
    onTick(state: AoeStateV2, tick: number, prng: DeterministicRng): AoeClientInput[] {
      if (state.phase !== "PLAYING") return [];
      if ((tick + stagger) % profile.reactionDelayTicks !== 0) return [];
      if (state.eliminated.includes(me)) return [];
      // A mistake = a skipped decision tick (looks like slow play, never illegal).
      if (prng.rangeFixed(0, 999) < profile.mistakeRatePermille) return [];

      const out: AoeClientInput[] = [];
      const mine = state.entities.filter(e => e.ownerId === me);
      const myTc = mine.find(e => e.kind === "TOWN_CENTER");
      if (!myTc) return [];
      const villagers = mine.filter(e => e.kind === "VILLAGER");
      const army = mine.filter(e => e.kind === "CLUBMAN");
      const trees = state.entities.filter(e => e.kind === "TREE");
      const enemies = state.entities.filter(e =>
        e.ownerId !== null && e.ownerId !== me && !state.eliminated.includes(e.ownerId));
      const stock = state.resources[me] ?? { wood: 0, food: 0 };

      // --- ECONOMY: idle villagers chop the nearest tree ---
      for (const v of villagers) {
        if (v.state === "IDLE") {
          const tree = nearest(v, trees);
          if (tree) out.push({ type: "GATHER", playerId: me, entityId: v.id, resourceId: tree.id });
        }
      }
      // Train order: villagers first while under target, then army.
      if (!state.production[me]) {
        if (villagers.length < bal.botVillagerTargetByTier[tier]
          && stock.food >= bal.villagerCostFood) {
          out.push({ type: "TRAIN", playerId: me, unit: "VILLAGER" });
        } else if (army.length < bal.botArmyTargetByTier[tier]
          && stock.food >= bal.clubmanCostFood && stock.wood >= bal.clubmanCostWood) {
          out.push({ type: "TRAIN", playerId: me, unit: "CLUBMAN" });
        }
      }

      // --- ATTACK / RETREAT ---
      const attackFrom = bal.botAttackTickByTier[tier];
      if (tick >= attackFrom && army.length > 0 && enemies.length > 0) {
        // Tier ≥ 2: retreat when outnumbered ⅓+ by the largest enemy army.
        const enemyArmies = new Map<string, number>();
        for (const e of enemies) {
          if (e.kind === "CLUBMAN") {
            enemyArmies.set(e.ownerId!, (enemyArmies.get(e.ownerId!) ?? 0) + 1);
          }
        }
        const biggestEnemyArmy = Math.max(0, ...enemyArmies.values());
        if (tier >= 2 && army.length * 3 < biggestEnemyArmy * 2) {
          for (const c of army) {
            if (c.state !== "MOVE") {
              out.push({
                type: "MOVE_ENTITY", playerId: me, entityId: c.id,
                targetX: myTc.x, targetY: myTc.y,
              });
            }
          }
          return out;
        }
        const enemyUnits = enemies.filter(e => e.kind !== "TOWN_CENTER");
        for (const c of army) {
          if (c.state === "ATTACK") continue; // already engaged
          const target = nearest(c, enemyUnits.length > 0 ? enemyUnits : enemies);
          if (target) {
            out.push({ type: "ATTACK_ENTITY", playerId: me, entityId: c.id, targetId: target.id });
          }
        }
      }

      return out;
    },
  };
}
