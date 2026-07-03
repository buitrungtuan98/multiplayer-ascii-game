import { FixedPoint, PRNG } from "@ascii-game/core-math";
import { BaseGameEngine, MovementSystem, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type {
  BaseGameState, PlayerMetadata, RoomInitConfig, Seat,
} from "@ascii-game/shared-types";
import type {
  AoeBalance, AoeClientInput, AoeEntity, AoeStateV2,
} from "@ascii-game/shared-types/games/aoe-1";
import { AoeInputSchema } from "@ascii-game/shared-types/schemas/aoe-1";
import { createAoeBot } from "./bot";
import { manifest } from "./manifest";

function dist2(a: AoeEntity, b: AoeEntity): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

export class AoeEngine extends BaseGameEngine<AoeStateV2, AoeClientInput, AoeBalance> {
  private get balance(): AoeBalance {
    return this.config.balance;
  }

  protected initState(rng: PRNG): Omit<AoeStateV2, keyof BaseGameState> {
    const bal = this.balance;
    const entities: AoeStateV2["entities"] = [];
    // Same PRNG call order as the legacy engine: x then y per tree. Tree hp IS its
    // remaining wood store (2d: chopping drains it; at 0 the tree falls).
    for (let i = 0; i < bal.treeCount; i++) {
      const tx = rng.rangeFixed(FixedPoint.fromFloat(2), FixedPoint.fromFloat(18));
      const ty = rng.rangeFixed(FixedPoint.fromFloat(2), FixedPoint.fromFloat(18));
      entities.push({
        id: `tree_${i}`,
        kind: "TREE",
        ownerId: null,
        x: tx, y: ty,
        hp: bal.treeWood,
        state: "IDLE",
      });
    }
    return {
      entities, resources: {}, production: {}, eliminated: [], winnerId: null, nextEntityId: 1,
    };
  }

  protected onPlayerJoin(state: AoeStateV2, seat: Seat): void {
    const bal = this.balance;
    state.resources[seat.playerId] = { wood: bal.startWood, food: bal.startFood };
    state.production[seat.playerId] = null;

    const seatCount = state.seats.length;
    const spawnX = FixedPoint.fromFloat(seatCount * 5);
    const spawnY = FixedPoint.fromFloat(seatCount * 5);

    state.entities.push({
      id: `tc_${seat.playerId}`,
      kind: "TOWN_CENTER",
      ownerId: seat.playerId,
      x: spawnX, y: spawnY,
      hp: bal.townCenterHp,
      state: "IDLE",
    });

    for (let j = 0; j < bal.villagerCount; j++) {
      state.entities.push({
        id: `v_${seat.playerId}_${j}`,
        kind: "VILLAGER",
        ownerId: seat.playerId,
        x: spawnX + FixedPoint.fromFloat(j),
        y: spawnY + FixedPoint.fromFloat(j),
        hp: bal.villagerHp,
        state: "IDLE",
      });
    }
  }

  protected onPlayerLeave(state: AoeStateV2, seat: Seat): void {
    state.entities = state.entities.filter(e => e.ownerId !== seat.playerId);
    delete state.resources[seat.playerId];
    delete state.production[seat.playerId];
    state.eliminated = state.eliminated.filter(p => p !== seat.playerId);
  }

  protected reduce(state: AoeStateV2, inputs: AoeClientInput[], tick: number, _rng: PRNG): AoeStateV2 {
    const bal = this.balance;

    // 1) Orders.
    for (const input of inputs) {
      if (state.eliminated.includes(input.playerId)) continue;
      if (input.type === "MOVE_ENTITY") {
        const entity = state.entities.find(e => e.id === input.entityId);
        if (entity && entity.ownerId === input.playerId && entity.kind !== "TOWN_CENTER") {
          entity.state = "MOVE";
          entity.targetX = input.targetX;
          entity.targetY = input.targetY;
          entity.targetId = undefined;
        }
      } else if (input.type === "GATHER") {
        const villager = state.entities.find(e => e.id === input.entityId);
        const tree = state.entities.find(e => e.id === input.resourceId);
        if (villager && villager.ownerId === input.playerId && villager.kind === "VILLAGER"
          && tree && tree.kind === "TREE") {
          villager.state = "GATHER";
          villager.targetId = tree.id;
        }
      } else if (input.type === "ATTACK_ENTITY") {
        const attacker = state.entities.find(e => e.id === input.entityId);
        const target = state.entities.find(e => e.id === input.targetId);
        if (attacker && attacker.ownerId === input.playerId
          && (attacker.kind === "CLUBMAN" || attacker.kind === "VILLAGER")
          && target && target.ownerId !== null && target.ownerId !== input.playerId) {
          attacker.state = "ATTACK";
          attacker.targetId = target.id;
        }
      } else if (input.type === "TRAIN") {
        this.performTrain(state, input.playerId, input.unit, tick);
      }
    }

    // 2) Production completes: the unit pops next to its TC.
    for (const playerId of Object.keys(state.production)) {
      const job = state.production[playerId];
      if (!job || tick < job.readyAtTick) continue;
      state.production[playerId] = null;
      const tc = state.entities.find(e => e.kind === "TOWN_CENTER" && e.ownerId === playerId);
      if (!tc) continue; // TC fell while training
      const isVillager = job.unit === "VILLAGER";
      state.entities.push({
        id: `${isVillager ? "v" : "c"}${state.nextEntityId++}_${playerId}`,
        kind: job.unit,
        ownerId: playerId,
        x: tc.x + bal.tcSpawnOffsetFixed,
        y: tc.y + bal.tcSpawnOffsetFixed,
        hp: isVillager ? bal.villagerHp : bal.clubmanHp,
        state: "IDLE",
      });
    }

    // 3) Movement + chase/approach + gather + combat.
    const gatherTick = tick % bal.gatherIntervalTicks === 0;
    const strikeTick = tick % bal.attackCooldownTicks === 0;
    const gatherRange2 = bal.gatherRangeFixed * bal.gatherRangeFixed;
    const attackRange2 = bal.attackRangeFixed * bal.attackRangeFixed;

    for (const e of state.entities) {
      if (e.state === "MOVE") {
        if (MovementSystem.stepToward(e, bal.moveSpeedFixed)) e.state = "IDLE";
      } else if (e.state === "GATHER") {
        const tree = e.targetId ? state.entities.find(t => t.id === e.targetId) : undefined;
        if (!tree) {
          e.state = "IDLE";
          e.targetId = undefined;
          continue;
        }
        if (dist2(e, tree) > gatherRange2) {
          e.targetX = tree.x;
          e.targetY = tree.y;
          MovementSystem.stepToward(e, bal.moveSpeedFixed);
        } else if (gatherTick && e.ownerId) {
          // Chop: wood flows straight to the stockpile (the deposit shuttle is an
          // intentional simplification — documented in the README).
          const take = Math.min(bal.gatherAmount, tree.hp);
          tree.hp -= take;
          const stock = state.resources[e.ownerId];
          if (stock) stock.wood += take;
          if (tree.hp <= 0) {
            state.entities = state.entities.filter(t => t.id !== tree.id);
            e.state = "IDLE";
            e.targetId = undefined;
          }
        }
      } else if (e.state === "ATTACK") {
        const target = e.targetId ? state.entities.find(t => t.id === e.targetId) : undefined;
        if (!target) {
          e.state = "IDLE";
          e.targetId = undefined;
          continue;
        }
        if (dist2(e, target) > attackRange2) {
          e.targetX = target.x; // auto-chase a moving target
          e.targetY = target.y;
          MovementSystem.stepToward(e, bal.moveSpeedFixed);
        } else if (strikeTick) {
          target.hp -= e.kind === "CLUBMAN" ? bal.clubmanDamage : bal.villagerDamage;
          if (target.hp <= 0) {
            state.entities = state.entities.filter(t => t.id !== target.id);
            e.state = "IDLE";
            e.targetId = undefined;
          }
        }
      }
    }

    // 4) Elimination: a seated player with no Town Center is out — their remaining
    //    entities collapse with it. Last one standing (of ≥ 2 seated) wins.
    for (const seatEntry of state.seats) {
      const playerId = seatEntry.playerId;
      if (state.eliminated.includes(playerId)) continue;
      if (!state.resources[playerId]) continue; // never spawned (mid-join edge)
      const hasTc = state.entities.some(e => e.kind === "TOWN_CENTER" && e.ownerId === playerId);
      if (!hasTc) {
        state.eliminated.push(playerId);
        state.entities = state.entities.filter(e => e.ownerId !== playerId);
        state.production[playerId] = null;
      }
    }
    if (state.seats.length >= 2 && state.winnerId === null) {
      const standing = state.seats.filter(s => !state.eliminated.includes(s.playerId));
      if (standing.length === 1) state.winnerId = standing[0].playerId;
    }

    return state;
  }

  private performTrain(state: AoeStateV2, playerId: string, unit: 'VILLAGER' | 'CLUBMAN', tick: number): void {
    const bal = this.balance;
    if (state.production[playerId]) return; // one job at a time
    if (!state.entities.some(e => e.kind === "TOWN_CENTER" && e.ownerId === playerId)) return;
    const stock = state.resources[playerId];
    if (!stock) return;
    if (unit === "VILLAGER") {
      if (stock.food < bal.villagerCostFood) return;
      stock.food -= bal.villagerCostFood;
      state.production[playerId] = { unit, readyAtTick: tick + bal.villagerBuildTicks };
    } else {
      if (stock.food < bal.clubmanCostFood || stock.wood < bal.clubmanCostWood) return;
      stock.food -= bal.clubmanCostFood;
      stock.wood -= bal.clubmanCostWood;
      state.production[playerId] = { unit, readyAtTick: tick + bal.clubmanBuildTicks };
    }
  }

  protected validateGameInput(player: PlayerMetadata, input: AoeClientInput, state: AoeStateV2): boolean {
    if (state.eliminated.includes(player.playerId)) return false; // spectators
    if (input.type === "MOVE_ENTITY" || input.type === "GATHER" || input.type === "ATTACK_ENTITY") {
      const entity = state.entities.find(e => e.id === input.entityId);
      if (!entity || entity.ownerId !== player.playerId) return false;
    }
    if (input.type === "GATHER") {
      const tree = state.entities.find(e => e.id === input.resourceId);
      if (!tree || tree.kind !== "TREE") return false;
    }
    if (input.type === "ATTACK_ENTITY") {
      const target = state.entities.find(e => e.id === input.targetId);
      if (!target || target.ownerId === null || target.ownerId === player.playerId) return false;
    }
    return true;
  }

  protected isGameOver(state: AoeStateV2): boolean {
    return state.winnerId !== null;
  }
}

export const aoeServer: ServerGameModule<AoeStateV2, AoeClientInput, AoeBalance> = {
  manifest,
  createEngine: (config: RoomInitConfig<AoeBalance>) => new AoeEngine(config),
  inputSchema: AoeInputSchema,
  createBot: createAoeBot,
};

export type { AoeBalance, AoeClientInput, AoeStateV2 };
