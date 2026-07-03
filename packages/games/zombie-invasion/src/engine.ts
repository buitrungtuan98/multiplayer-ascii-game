import { FlowField, PRNG, Vector2 } from "@ascii-game/core-math";
import { BaseGameEngine, MovementSystem, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type {
  BaseGameState, Entity, RoomInitConfig, Seat,
  ZombieBalance, ZombieClientInput, ZombieStateV2,
} from "@ascii-game/shared-types";
import { ZombieInputSchema } from "@ascii-game/shared-types/schemas/zombie-invasion";
import { createZombieBot } from "./bot";
import { manifest } from "./manifest";

export class ZombieEngine extends BaseGameEngine<ZombieStateV2, ZombieClientInput, ZombieBalance> {
  // Derived scratch only (Decision D5): rebuilt per room instance, regenerated per
  // tick from state — never authoritative.
  private flowField = new FlowField(100, 100);
  private tmp = new Vector2();

  private get balance(): ZombieBalance {
    return this.config.balance;
  }

  protected initState(_rng: PRNG): Omit<ZombieStateV2, keyof BaseGameState> {
    return { entities: [], wave: 1, score: 0, nextEntityId: 1 };
  }

  protected onPlayerJoin(state: ZombieStateV2, seat: Seat): void {
    state.entities.push({
      id: seat.playerId,
      kind: "HERO",
      ownerId: seat.playerId,
      x: this.balance.heroSpawnFixed.x,
      y: this.balance.heroSpawnFixed.y,
      hp: this.balance.heroHp,
      state: "IDLE",
    });
  }

  protected onPlayerLeave(state: ZombieStateV2, seat: Seat): void {
    state.entities = state.entities.filter(e => e.id !== seat.playerId);
  }

  protected reduce(state: ZombieStateV2, inputs: ZombieClientInput[], tick: number, _rng: PRNG): ZombieStateV2 {
    const bal = this.balance;
    const map = this.config.mapDimensions ?? { x: 100000, y: 100000 };

    for (const input of inputs) {
      const hero = state.entities.find(e => e.kind === "HERO" && e.id === input.playerId);
      if (hero) {
        hero.x += input.dirX * bal.heroMoveSpeedFixed;
        hero.y += input.dirY * bal.heroMoveSpeedFixed;
        MovementSystem.clampToMap(hero, map);
      }
    }

    const zombieCount = state.entities.reduce((n, e) => n + (e.kind === "ZOMBIE" ? 1 : 0), 0);
    if (tick % bal.spawnIntervalTicks === 0 && zombieCount < bal.maxZombies) {
      state.entities.push({
        id: `z${state.nextEntityId++}`,
        kind: "ZOMBIE",
        ownerId: null,
        x: 0, y: 0,
        hp: bal.zombieHp,
        state: "WALK",
      });
    }

    const firstHero = state.entities.find(e => e.kind === "HERO");
    if (firstHero) {
      this.flowField.generate(Math.floor(firstHero.x / 1000), Math.floor(firstHero.y / 1000));
      for (const e of state.entities) {
        if (e.kind === "ZOMBIE") {
          MovementSystem.stepFlowField(e, this.flowField, bal.zombieMoveSpeedFixed, this.tmp);
        }
      }
    }

    return state;
  }

  protected isGameOver(_state: ZombieStateV2): boolean {
    return false; // endless survival; win/lose lands with combat (ROADMAP 2b)
  }
}

export const zombieServer: ServerGameModule<ZombieStateV2, ZombieClientInput, ZombieBalance> = {
  manifest,
  createEngine: (config: RoomInitConfig<ZombieBalance>) => new ZombieEngine(config),
  inputSchema: ZombieInputSchema,
  createBot: (seat, difficulty, config) => createZombieBot(seat, difficulty, config),
};

export type { ZombieStateV2, ZombieClientInput, Entity };
