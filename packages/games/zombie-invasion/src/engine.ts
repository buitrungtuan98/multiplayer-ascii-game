import { FlowField, PRNG, Vector2 } from "@ascii-game/core-math";
import { BaseGameEngine, MovementSystem, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type {
  BaseGameState, Entity, PlayerMetadata, RoomInitConfig, Seat,
  ZombieBalance, ZombieClientInput, ZombieStateV2,
} from "@ascii-game/shared-types";
import { ZombieInputSchema } from "@ascii-game/shared-types/schemas/zombie-invasion";
import { createZombieBot } from "./bot";
import { manifest } from "./manifest";

type ZEntity = ZombieStateV2["entities"][number];

function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy; // ≤ (2·10^5)² ·2 ≈ 8·10^10 — safely inside 2^53
}

export class ZombieEngine extends BaseGameEngine<ZombieStateV2, ZombieClientInput, ZombieBalance> {
  // Derived scratch only (Decision D5): rebuilt per room instance, regenerated per
  // tick from state — never authoritative.
  private flowField = new FlowField(100, 100);
  private tmp = new Vector2();

  private get balance(): ZombieBalance {
    return this.config.balance;
  }

  protected initState(_rng: PRNG): Omit<ZombieStateV2, keyof BaseGameState> {
    return {
      entities: [], wave: 1, score: 0, nextEntityId: 1,
      spawnedThisWave: 0, graceUntilTick: 0, kills: {}, cooldownUntil: {}, shots: [],
    };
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
    state.kills[seat.playerId] = state.kills[seat.playerId] ?? 0;
  }

  protected onPlayerLeave(state: ZombieStateV2, seat: Seat): void {
    state.entities = state.entities.filter(e => e.id !== seat.playerId);
    delete state.cooldownUntil[seat.playerId];
  }

  protected validateGameInput(_player: PlayerMetadata, input: ZombieClientInput, state: ZombieStateV2): boolean {
    // Dead heroes spectate: their inputs never enter the queue.
    const hero = state.entities.find(e => e.kind === "HERO" && e.id === input.playerId);
    return !!hero && hero.state !== "DEAD";
  }

  protected reduce(state: ZombieStateV2, inputs: ZombieClientInput[], tick: number, rng: PRNG): ZombieStateV2 {
    const bal = this.balance;
    const map = this.config.mapDimensions ?? { x: 100000, y: 100000 };
    state.shots = []; // tracers live exactly one tick

    // 1) Player inputs (movement + hitscan shots).
    for (const input of inputs) {
      const hero = state.entities.find(e => e.kind === "HERO" && e.id === input.playerId);
      if (!hero || hero.state === "DEAD") continue;

      if (input.type === "MOVE") {
        hero.x += input.dirX * bal.heroMoveSpeedFixed;
        hero.y += input.dirY * bal.heroMoveSpeedFixed;
        MovementSystem.clampToMap(hero, map);
      } else if (input.type === "SHOOT") {
        this.performShot(state, hero, input.targetX, input.targetY, tick);
      }
    }

    // 2) Wave logic: grace countdown, then PRNG perimeter spawns until the quota.
    if (state.graceUntilTick > 0) {
      if (tick >= state.graceUntilTick) {
        state.wave++;
        state.spawnedThisWave = 0;
        state.graceUntilTick = 0;
      }
    } else {
      const quota = bal.baseWaveCount + (state.wave - 1) * bal.waveCountGrowth;
      const zombiesAlive = state.entities.some(e => e.kind === "ZOMBIE");
      if (state.spawnedThisWave < quota) {
        const zombieCount = state.entities.reduce((n, e) => n + (e.kind === "ZOMBIE" ? 1 : 0), 0);
        if (tick % bal.spawnIntervalTicks === 0 && zombieCount < bal.maxZombies) {
          state.entities.push(this.spawnZombieAtPerimeter(state, map, rng));
          state.spawnedThisWave++;
        }
      } else if (!zombiesAlive) {
        state.graceUntilTick = tick + bal.waveGraceTicks;
      }
    }

    // 3) Zombies chase the first LIVING hero via the flow field.
    const targetHero = state.entities.find(e => e.kind === "HERO" && e.state !== "DEAD");
    if (targetHero) {
      this.flowField.generate(Math.floor(targetHero.x / 1000), Math.floor(targetHero.y / 1000));
      for (const e of state.entities) {
        if (e.kind === "ZOMBIE") {
          MovementSystem.stepFlowField(e, this.flowField, bal.zombieMoveSpeedFixed, this.tmp);
        }
      }
    }

    // 4) Contact damage on a global cadence; heroes at 0 hp fall to DEAD (spectate).
    if (tick % bal.zombieAttackIntervalTicks === 0) {
      const reach2 = bal.contactRangeFixed * bal.contactRangeFixed;
      for (const z of state.entities) {
        if (z.kind !== "ZOMBIE") continue;
        for (const h of state.entities) {
          if (h.kind !== "HERO" || h.state === "DEAD") continue;
          if (dist2(z.x, z.y, h.x, h.y) <= reach2) {
            h.hp -= bal.zombieContactDamage;
            if (h.hp <= 0) {
              h.hp = 0;
              h.state = "DEAD";
            }
            break; // one bite per zombie per cadence
          }
        }
      }
    }

    return state;
  }

  /** Hitscan: snap to the nearest living zombie within aimRadius of the aim point,
   *  require it inside shootRange of the hero, respect the per-hero cooldown. A miss
   *  still consumes the cooldown (no free re-aims). */
  private performShot(state: ZombieStateV2, hero: ZEntity, targetX: number, targetY: number, tick: number): void {
    const bal = this.balance;
    if ((state.cooldownUntil[hero.id] ?? 0) > tick) return;
    state.cooldownUntil[hero.id] = tick + bal.shootCooldownTicks;

    const aim2 = bal.aimRadiusFixed * bal.aimRadiusFixed;
    const range2 = bal.shootRangeFixed * bal.shootRangeFixed;
    let hit: ZEntity | null = null;
    let bestD2 = aim2 + 1;
    for (const z of state.entities) {
      if (z.kind !== "ZOMBIE") continue;
      if (dist2(z.x, z.y, hero.x, hero.y) > range2) continue;
      const d2 = dist2(z.x, z.y, targetX, targetY);
      if (d2 <= aim2 && d2 < bestD2) {
        bestD2 = d2;
        hit = z;
      }
    }

    if (hit) {
      hit.hp -= bal.shootDamage;
      if (hit.hp <= 0) {
        state.entities = state.entities.filter(e => e.id !== hit!.id);
        state.score += bal.zombieKillScore;
        state.kills[hero.id] = (state.kills[hero.id] ?? 0) + 1;
      }
    }
    state.shots.push({
      fromId: hero.id,
      x1: hero.x, y1: hero.y,
      x2: hit ? hit.x : targetX,
      y2: hit ? hit.y : targetY,
      hitId: hit ? hit.id : null,
    });
  }

  private spawnZombieAtPerimeter(state: ZombieStateV2, map: { x: number; y: number }, rng: PRNG): ZEntity {
    const bal = this.balance;
    const side = rng.rangeFixed(0, 3);
    const alongX = rng.rangeFixed(0, map.x);
    const alongY = rng.rangeFixed(0, map.y);
    const pos =
      side === 0 ? { x: alongX, y: 0 }
      : side === 1 ? { x: map.x, y: alongY }
      : side === 2 ? { x: alongX, y: map.y }
      : { x: 0, y: alongY };
    return {
      id: `z${state.nextEntityId++}`,
      kind: "ZOMBIE",
      ownerId: null,
      x: pos.x, y: pos.y,
      hp: bal.zombieHp + (state.wave - 1) * bal.waveHpGrowth,
      state: "WALK",
    };
  }

  /** Team wipe ends the run (endless waves otherwise — score is the goal). */
  protected isGameOver(state: ZombieStateV2): boolean {
    const heroes = state.entities.filter(e => e.kind === "HERO");
    return heroes.length > 0 && heroes.every(h => h.state === "DEAD");
  }
}

export const zombieServer: ServerGameModule<ZombieStateV2, ZombieClientInput, ZombieBalance> = {
  manifest,
  createEngine: (config: RoomInitConfig<ZombieBalance>) => new ZombieEngine(config),
  inputSchema: ZombieInputSchema,
  createBot: (seat, difficulty, config) => createZombieBot(seat, difficulty, config),
};

export type { ZombieStateV2, ZombieClientInput, Entity };
