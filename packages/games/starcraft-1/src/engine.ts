import { FixedPoint, type PRNG } from "@ascii-game/core-math";
import { BaseGameEngine, MovementSystem, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type {
  BaseGameState, Entity, PlayerMetadata, RoomInitConfig, Seat,
} from "@ascii-game/shared-types";
import type { ScBalance, ScClientInput, ScStateV2 } from "@ascii-game/shared-types/games/starcraft-1";
import { ScInputSchema } from "@ascii-game/shared-types/schemas/starcraft-1";
import { manifest } from "./manifest";

export class ScEngine extends BaseGameEngine<ScStateV2, ScClientInput, ScBalance> {
  private get balance(): ScBalance {
    return this.config.balance;
  }

  protected initState(_rng: PRNG): Omit<ScStateV2, keyof BaseGameState> {
    // The legacy engine seeded this.prng here but never drew from it — nothing to port.
    return { entities: [], minerals: {}, nextEntityId: 1 };
  }

  protected onPlayerJoin(state: ScStateV2, seat: Seat): void {
    const bal = this.balance;
    state.minerals[seat.playerId] = bal.startMinerals;

    // The base already pushed the seat, so seats.length is the legacy 1-based pIdx.
    const seatCount = state.seats.length;
    const spawnX = FixedPoint.fromFloat(seatCount * 5);
    const spawnY = FixedPoint.fromFloat(seatCount * 5);

    state.entities.push({
      id: `base_${seat.playerId}`, kind: "BASE", ownerId: seat.playerId,
      x: spawnX, y: spawnY, hp: bal.baseHp, state: "IDLE",
    });
    for (let j = 0; j < bal.marineCount; j++) {
      state.entities.push({
        id: `marine_${seat.playerId}_${j}`, kind: "MARINE", ownerId: seat.playerId,
        x: spawnX + FixedPoint.fromFloat(j), y: spawnY + FixedPoint.fromFloat(j),
        hp: bal.marineHp, state: "IDLE",
      });
    }
    state.entities.push({
      id: `muta_${seat.playerId}_0`, kind: "MUTALISK", ownerId: seat.playerId,
      x: spawnX, y: spawnY + FixedPoint.fromFloat(2), hp: bal.mutaliskHp, state: "IDLE",
    });
  }

  protected onPlayerLeave(state: ScStateV2, seat: Seat): void {
    state.entities = state.entities.filter(e => e.ownerId !== seat.playerId);
    delete state.minerals[seat.playerId];
  }

  protected reduce(state: ScStateV2, inputs: ScClientInput[], _tick: number, _rng: PRNG): ScStateV2 {
    const bal = this.balance;

    for (const input of inputs) {
      if (input.type === "MOVE_ENTITY") {
        const entity = state.entities.find(e => e.id === input.entityId);
        if (entity && entity.ownerId === input.playerId) {
          entity.state = "MOVE";
          entity.targetX = input.targetX;
          entity.targetY = input.targetY;
        }
      }
    }

    for (const entity of state.entities) {
      if (entity.state === "MOVE") {
        const speed = entity.kind === "MUTALISK" ? bal.flySpeedFixed : bal.groundSpeedFixed;
        if (MovementSystem.stepToward(entity, speed)) {
          entity.state = "IDLE";
        }
      }
    }

    return state;
  }

  protected validateGameInput(player: PlayerMetadata, input: ScClientInput, state: ScStateV2): boolean {
    if (input.type === "MOVE_ENTITY") {
      const entity = state.entities.find(e => e.id === input.entityId);
      if (!entity || entity.ownerId !== player.playerId) return false;
    }
    return true;
  }

  protected isGameOver(_state: ScStateV2): boolean {
    return false; // no combat/win condition yet — same as the legacy prototype
  }
}

export const scServer: ServerGameModule<ScStateV2, ScClientInput, ScBalance> = {
  manifest,
  createEngine: (config: RoomInitConfig<ScBalance>) => new ScEngine(config),
  inputSchema: ScInputSchema,
};

export type { ScStateV2, ScClientInput, Entity };
