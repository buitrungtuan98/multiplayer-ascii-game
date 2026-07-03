import { FixedPoint, PRNG } from "@ascii-game/core-math";
import { BaseGameEngine, MovementSystem, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type {
  BaseGameState, PlayerMetadata, RoomInitConfig, Seat,
} from "@ascii-game/shared-types";
import type { AoeBalance, AoeClientInput, AoeStateV2 } from "@ascii-game/shared-types/games/aoe-1";
import { AoeInputSchema } from "@ascii-game/shared-types/schemas/aoe-1";
import { manifest } from "./manifest";

export class AoeEngine extends BaseGameEngine<AoeStateV2, AoeClientInput, AoeBalance> {
  private get balance(): AoeBalance {
    return this.config.balance;
  }

  protected initState(rng: PRNG): Omit<AoeStateV2, keyof BaseGameState> {
    const bal = this.balance;
    const entities: AoeStateV2["entities"] = [];
    // Same PRNG call order as the legacy engine: x then y per tree.
    for (let i = 0; i < bal.treeCount; i++) {
      const tx = rng.rangeFixed(FixedPoint.fromFloat(2), FixedPoint.fromFloat(18));
      const ty = rng.rangeFixed(FixedPoint.fromFloat(2), FixedPoint.fromFloat(18));
      // Legacy trees carried `resources: 100` but nothing ever read it — gathering is
      // unimplemented (ROADMAP 2d). The generic Entity drops the dead field;
      // balance.treeWood preserves the value for when gathering lands.
      entities.push({
        id: `tree_${i}`,
        kind: "TREE",
        ownerId: null,
        x: tx, y: ty,
        hp: bal.treeHp,
        state: "IDLE",
      });
    }
    return { entities, resources: {}, nextEntityId: 1 };
  }

  protected onPlayerJoin(state: AoeStateV2, seat: Seat): void {
    const bal = this.balance;
    state.resources[seat.playerId] = { wood: bal.startWood, food: bal.startFood };

    // The base already seated this player, so seats.length matches the legacy
    // 1-based pIdx (players.length after push).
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
  }

  protected reduce(state: AoeStateV2, inputs: AoeClientInput[], _tick: number, _rng: PRNG): AoeStateV2 {
    for (const input of inputs) {
      if (input.type === "MOVE_ENTITY") {
        // Ownership re-checked at apply time (validateInput ran against an older state).
        const entity = state.entities.find(e => e.id === input.entityId);
        if (entity && entity.ownerId === input.playerId) {
          entity.state = "MOVE";
          entity.targetX = input.targetX;
          entity.targetY = input.targetY;
        }
      }
    }

    // stepToward IS the legacy dominant-axis step, extracted (FOUNDATION §3.5):
    // same snap-when-close check, same axis pick, same order — tick-for-tick parity.
    for (const e of state.entities) {
      if (e.state === "MOVE") {
        if (MovementSystem.stepToward(e, this.balance.moveSpeedFixed)) e.state = "IDLE";
      }
    }

    return state;
  }

  protected validateGameInput(player: PlayerMetadata, input: AoeClientInput, state: AoeStateV2): boolean {
    if (input.type === "MOVE_ENTITY") {
      const entity = state.entities.find(e => e.id === input.entityId);
      if (!entity || entity.ownerId !== player.playerId) return false;
    }
    return true;
  }

  protected isGameOver(_state: AoeStateV2): boolean {
    return false; // win/lose lands with combat (ROADMAP 2d)
  }
}

export const aoeServer: ServerGameModule<AoeStateV2, AoeClientInput, AoeBalance> = {
  manifest,
  createEngine: (config: RoomInitConfig<AoeBalance>) => new AoeEngine(config),
  inputSchema: AoeInputSchema,
};

export type { AoeBalance, AoeClientInput, AoeStateV2 };
