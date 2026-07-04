import type { PRNG } from "@ascii-game/core-math";
import { BaseGameEngine, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type { BaseGameState, PlayerMetadata, RoomInitConfig, Seat } from "@ascii-game/shared-types";
import type {
  ChickenInvadersBalance, ChickenInvadersClientInput, ChickenInvadersStateV3,
  ChickenPlayer, ChickenSlot, ChickenWave,
} from "@ascii-game/shared-types/games/chicken-invaders";
import { ChickenInvadersInputSchema } from "@ascii-game/shared-types/schemas/chicken-invaders";
import { createChickenBot } from "./bot";
import { manifest } from "./manifest";

type Balance = ChickenInvadersBalance;
type State = ChickenInvadersStateV3;
type Input = ChickenInvadersClientInput;

/** Cheap 32-bit avalanche combine (no PRNG stream consumption): seeds the boss
 *  segment-destruction order from (room seed, level). Always ≥ 1. */
export function hash32(a: number, b: number): number {
  let h = (a ^ Math.imul(b, 2654435761)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  return (h % 2147483646) + 1;
}

// Integer sine table, ×1000, 60 entries (6° steps) — the determinism policy bans
// Math.sin in engines (STANDARDS §3); a wheel orbit needs only this resolution.
const SIN_1000 = [
  0, 105, 208, 309, 407, 500, 588, 669, 743, 809,
  866, 914, 951, 978, 995, 1000, 995, 978, 951, 914,
  866, 809, 743, 669, 588, 500, 407, 309, 208, 105,
  0, -105, -208, -309, -407, -500, -588, -669, -743, -809,
  -866, -914, -951, -978, -995, -1000, -995, -978, -951, -914,
  -866, -809, -743, -669, -588, -500, -407, -309, -208, -105,
];
const TAB = SIN_1000.length;
const sin1000 = (i: number): number => SIN_1000[((i % TAB) + TAB) % TAB];
const cos1000 = (i: number): number => sin1000(i + TAB / 4);

/** Symmetric triangle wave in [-amp, +amp] with the given period. */
function triangleWave(t: number, period: number, amp: number): number {
  const half = period / 2;
  const m = t % period;
  return m < half
    ? -amp + Math.floor((2 * amp * m) / half)
    : amp - Math.floor((2 * amp * (m - half)) / half);
}

export const PATTERN = { SWAY: 0, WHEEL: 1, DIVE: 2 } as const;

/** Formation origin for a pattern at a phase tick — pure integers (design §2). */
export function formationOrigin(
  patternId: number, phaseTick: number, bal: Balance, map: { x: number; y: number },
): { x: number; y: number } {
  const width = (bal.formationCols - 1) * bal.slotSpacingXFixed;
  const baseX = Math.floor((map.x - width) / 2);
  const baseY = 8000;
  const descent = Math.min(phaseTick * bal.descentPerTickFixed, bal.descentMaxFixed);

  if (patternId === PATTERN.WHEEL) {
    const idx = Math.floor((phaseTick % bal.wheelPeriodTicks) * TAB / bal.wheelPeriodTicks);
    return {
      x: baseX + Math.floor((bal.wheelRadiusFixed * cos1000(idx)) / 1000),
      y: baseY + descent + Math.floor((bal.wheelRadiusFixed * sin1000(idx)) / 1000),
    };
  }
  // SWAY sways full-amplitude; DIVE keeps a gentler half-amplitude sway underneath.
  const amp = patternId === PATTERN.DIVE ? Math.floor(bal.swayAmplitudeFixed / 2) : bal.swayAmplitudeFixed;
  return { x: baseX + triangleWave(phaseTick, bal.swayPeriodTicks, amp), y: baseY + descent };
}

/** A diving chicken's extra offset: down-and-back triangle over the dive period
 *  (0 at the period edges, full depth mid-arc). */
export function diveOffset(phaseTick: number, bal: Balance): number {
  const half = Math.floor(bal.diveDepthFixed / 2);
  return half + triangleWave(phaseTick % bal.divePeriodTicks, bal.divePeriodTicks, half);
}

/** World position of a chicken slot (design §2: derived, never stored). */
export function chickenPos(
  slot: ChickenSlot, wave: ChickenWave, bal: Balance, map: { x: number; y: number },
): { x: number; y: number } {
  const origin = formationOrigin(wave.patternId, wave.phaseTick, bal, map);
  const pos = {
    x: origin.x + slot.slotCol * bal.slotSpacingXFixed,
    y: origin.y + slot.slotRow * bal.slotSpacingYFixed,
  };
  if (wave.patternId === PATTERN.DIVE && slot.id === wave.diveChickenId) {
    pos.y += diveOffset(wave.phaseTick, bal);
  }
  return pos;
}

export class ChickenInvadersEngine extends BaseGameEngine<State, Input, Balance> {
  private get balance(): Balance {
    return this.config.balance;
  }
  private get map(): { x: number; y: number } {
    return this.config.mapDimensions ?? { x: 80000, y: 50000 };
  }

  protected initState(_rng: PRNG): Omit<State, keyof BaseGameState> {
    return {
      players: [],
      wave: {
        index: 0, mode: "FORMATION", patternId: PATTERN.SWAY, phaseTick: 0,
        speedPermille: 1000, hpScalePermille: 1000,
        chickens: [], diveChickenId: -1, graceUntilTick: 0, endTick: 0,
      },
      boss: null,
      playerShots: [],
      eggs: [],
      drops: [],
      meteors: [],
      arcs: [],
      outcome: null,
      nextEntityId: 1,
    };
  }

  protected onPlayerJoin(state: State, seat: Seat, _rng: PRNG): void {
    state.players.push({
      playerId: seat.playerId,
      x: Math.floor(this.map.x / 2) + (seat.seatId - 1) * 5000,
      lives: this.balance.livesStart,
      score: 0,
      weaponType: "BLASTER",
      weaponLevel: 1,
      missiles: 1,
      food: 0,
      fireCooldownUntil: 0,
      respawnUntil: 0,
      shieldUntil: 0,
      heat: 0,
      overheatUntil: 0,
      heldDir: 0,
      moveTargetX: -1,
      autoFire: false,
    });
  }

  protected onPlayerLeave(state: State, seat: Seat): void {
    state.players = state.players.filter(p => p.playerId !== seat.playerId);
    state.playerShots = state.playerShots.filter(s => s.ownerId !== seat.playerId);
  }

  protected onGameStart(state: State, rng: PRNG): void {
    this.spawnWave(state, 1, rng);
  }

  protected validateGameInput(_p: PlayerMetadata, input: Input, state: State): boolean {
    const me = state.players.find(p => p.playerId === input.playerId);
    return !!me && me.lives > 0;
  }

  protected reduce(state: State, inputs: Input[], tick: number, rng: PRNG): State {
    const bal = this.balance;
    const map = this.map;

    // 1) Player inputs. MOVE is the legacy one-step nudge; MOVE_DIR/MOVE_TO set
    //    held intent that step 1.5 applies every tick (ROADMAP 4B-5).
    for (const input of inputs) {
      const me = state.players.find(p => p.playerId === input.playerId);
      if (!me || me.lives <= 0) continue;
      if (input.type === "MOVE") {
        me.x = Math.max(0, Math.min(map.x, me.x + input.dx * bal.shipSpeedFixed));
      } else if (input.type === "MOVE_DIR") {
        me.heldDir = input.dir;
        me.moveTargetX = -1; // keyboard intent overrides a stale pointer target
      } else if (input.type === "MOVE_TO") {
        me.moveTargetX = Math.max(0, Math.min(map.x, input.x));
      } else if (input.type === "FIRE") {
        this.performFire(state, me, tick);
      } else if (input.type === "SET_AUTOFIRE") {
        me.autoFire = input.on; // step 1.5 fires this same tick when ready
      } else if (input.type === "USE_MISSILE") {
        this.performMissile(state, me);
      }
    }

    // 1.5) Held intent: movement and autofire apply every tick while the seat is
    //      actually connected — a dropped connection must not leave a ship
    //      drifting and firing through its 30 s disconnect grace.
    for (const p of state.players) {
      if (p.lives <= 0) continue;
      const seat = state.seats.find(s => s.playerId === p.playerId);
      if (seat && seat.connected === false) continue;
      if (p.heldDir !== 0) {
        p.x = Math.max(0, Math.min(map.x, p.x + p.heldDir * bal.shipSpeedFixed));
      } else if (p.moveTargetX >= 0) {
        const d = p.moveTargetX - p.x;
        if (Math.abs(d) <= bal.shipSpeedFixed) p.x = p.moveTargetX;
        else p.x += d > 0 ? bal.shipSpeedFixed : -bal.shipSpeedFixed;
        p.x = Math.max(0, Math.min(map.x, p.x));
      }
      if (p.autoFire) this.performFire(state, p, tick);
    }

    // 2) Wave lifecycle: grace → next wave; the formation clock advances.
    if (state.wave.graceUntilTick > 0) {
      if (tick >= state.wave.graceUntilTick) this.spawnWave(state, state.wave.index + 1, rng);
    } else {
      state.wave.phaseTick++;
      // DIVE: pick the next diver at each period boundary.
      if (state.wave.patternId === PATTERN.DIVE
        && state.wave.chickens.length > 0
        && state.wave.phaseTick % bal.divePeriodTicks === 0) {
        state.wave.diveChickenId =
          state.wave.chickens[rng.rangeFixed(0, state.wave.chickens.length - 1)].id;
      }
    }

    // 3) Egg laying: each chicken rolls per tick; the boss lays on its own rate.
    const eggRate = Math.min(
      bal.eggRatePermilleBase + (state.wave.index - 1) * bal.eggRatePermillePerWave,
      bal.eggRatePermilleCap,
    );
    for (const slot of state.wave.chickens) {
      if (rng.rangeFixed(0, 999) < eggRate) {
        const pos = chickenPos(slot, state.wave, bal, map);
        state.eggs.push({ id: state.nextEntityId++, x: pos.x, y: pos.y });
      }
    }
    if (state.boss) {
      state.boss.phase++;
      state.boss.x = Math.floor(map.x / 2)
        + triangleWave(state.boss.phase, Math.floor(bal.wheelPeriodTicks * 5 / 3), Math.floor(map.x / 3));
      if (rng.rangeFixed(0, 999) < bal.bossEggRatePermille) {
        state.eggs.push({ id: state.nextEntityId++, x: state.boss.x, y: state.boss.y });
      }
    }

    // 4) Projectiles fly; collisions resolve.
    this.stepShots(state, rng);
    this.stepEggs(state, tick);
    this.stepDrops(state);

    // 5) Cleared screen → grace, then the next (possibly boss) wave.
    if (state.wave.graceUntilTick === 0
      && state.wave.chickens.length === 0 && state.boss === null && state.wave.index > 0) {
      state.wave.graceUntilTick = tick + bal.waveGraceTicks;
    }

    return state;
  }

  private performFire(state: State, me: ChickenPlayer, tick: number): void {
    const bal = this.balance;
    if (me.respawnUntil > tick) return; // guns cold while respawning
    if (me.fireCooldownUntil > tick) return;
    me.fireCooldownUntil = tick + bal.fireCooldownTicks[me.weaponLevel - 1];
    const spread: Record<number, number[]> = {
      1: [0], 2: [-1200, 1200], 3: [-2400, 0, 2400], 4: [-3600, -1200, 0, 1200, 3600],
    };
    for (const off of spread[me.weaponLevel]) {
      state.playerShots.push({
        id: state.nextEntityId++, ownerId: me.playerId,
        x: me.x + off, y: bal.shipYFixed - 2000, dmg: bal.shotDamage,
      });
    }
  }

  /** USE_MISSILE: clears every egg and blasts everything on screen (design §3).
   *  Kills score normally but roll no drops — no drop storms. */
  private performMissile(state: State, me: ChickenPlayer): void {
    if (me.missiles <= 0) return;
    me.missiles--;
    state.eggs = [];
    const bal = this.balance;
    const survivors: ChickenSlot[] = [];
    for (const slot of state.wave.chickens) {
      slot.hp -= bal.missileDamage;
      if (slot.hp > 0) survivors.push(slot);
      else me.score += bal.scoreTable.chicken;
    }
    state.wave.chickens = survivors;
    if (state.boss) {
      state.boss.hp -= bal.missileDamage;
      if (state.boss.hp <= 0) {
        me.score += bal.scoreTable.boss;
        state.boss = null;
      }
    }
  }

  private stepShots(state: State, rng: PRNG): void {
    const bal = this.balance;
    const map = this.map;
    const hit2 = bal.shotHitRadiusFixed * bal.shotHitRadiusFixed;
    const bossHit2 = bal.bossHitRadiusFixed * bal.bossHitRadiusFixed;
    const remaining: State["playerShots"] = [];

    for (const shot of state.playerShots) {
      shot.y -= bal.shotSpeedFixed;
      if (shot.y < 0) continue;

      let consumed = false;
      for (const slot of state.wave.chickens) {
        const pos = chickenPos(slot, state.wave, bal, map);
        const dx = pos.x - shot.x;
        const dy = pos.y - shot.y;
        if (dx * dx + dy * dy <= hit2) {
          consumed = true;
          slot.hp -= shot.dmg;
          if (slot.hp <= 0) {
            state.wave.chickens = state.wave.chickens.filter(c => c.id !== slot.id);
            if (state.wave.diveChickenId === slot.id) state.wave.diveChickenId = -1;
            this.onChickenKilled(state, shot.ownerId, pos.x, pos.y, rng);
          }
          break;
        }
      }
      if (!consumed && state.boss) {
        const dx = state.boss.x - shot.x;
        const dy = state.boss.y - shot.y;
        if (dx * dx + dy * dy <= bossHit2) {
          consumed = true;
          state.boss.hp -= shot.dmg;
          if (state.boss.hp <= 0) {
            const owner = state.players.find(p => p.playerId === shot.ownerId);
            if (owner) owner.score += bal.scoreTable.boss;
            state.boss = null;
          }
        }
      }
      if (!consumed) remaining.push(shot);
    }
    state.playerShots = remaining;
  }

  private onChickenKilled(state: State, killerId: string, x: number, y: number, rng: PRNG): void {
    const bal = this.balance;
    const killer = state.players.find(p => p.playerId === killerId);
    if (killer) killer.score += bal.scoreTable.chicken;
    const roll = rng.rangeFixed(0, 999);
    const { gift, food, missile } = bal.dropRatesPermille;
    if (roll < gift) {
      state.drops.push({ id: state.nextEntityId++, x, y, kind: "GIFT" });
    } else if (roll < gift + food) {
      state.drops.push({ id: state.nextEntityId++, x, y, kind: "FOOD" });
    } else if (roll < gift + food + missile) {
      state.drops.push({ id: state.nextEntityId++, x, y, kind: "MISSILE" });
    }
  }

  private stepEggs(state: State, tick: number): void {
    const bal = this.balance;
    const map = this.map;
    const hit2 = bal.shipHitRadiusFixed * bal.shipHitRadiusFixed;
    const remaining: State["eggs"] = [];

    for (const egg of state.eggs) {
      egg.y += bal.eggFallSpeedFixed;
      if (egg.y > map.y) continue;

      let smashed = false;
      for (const p of state.players) {
        if (p.lives <= 0 || p.respawnUntil > tick) continue; // out / invulnerable
        const dx = p.x - egg.x;
        const dy = bal.shipYFixed - egg.y;
        if (dx * dx + dy * dy <= hit2) {
          smashed = true;
          p.lives--;
          p.weaponLevel = Math.max(1, p.weaponLevel - 1) as ChickenPlayer["weaponLevel"];
          p.respawnUntil = tick + bal.respawnTicks;
          if (p.lives <= 0) {
            // Final death → spectator: held intent must not survive the ship.
            p.heldDir = 0;
            p.moveTargetX = -1;
            p.autoFire = false;
          }
          break;
        }
      }
      if (!smashed) remaining.push(egg);
    }
    state.eggs = remaining;
  }

  private stepDrops(state: State): void {
    const bal = this.balance;
    const map = this.map;
    const pick2 = bal.dropPickupRadiusFixed * bal.dropPickupRadiusFixed;
    const remaining: State["drops"] = [];

    for (const drop of state.drops) {
      drop.y += bal.dropFallSpeedFixed;
      if (drop.y > map.y) continue;

      let caught = false;
      for (const p of state.players) {
        if (p.lives <= 0) continue;
        const dx = p.x - drop.x;
        const dy = bal.shipYFixed - drop.y;
        if (dx * dx + dy * dy <= pick2) {
          caught = true;
          if (drop.kind === "GIFT") {
            p.weaponLevel = Math.min(4, p.weaponLevel + 1) as ChickenPlayer["weaponLevel"];
          } else if (drop.kind === "FOOD") {
            p.score += bal.scoreTable.food;
          } else {
            p.missiles++;
          }
          break;
        }
      }
      if (!caught) remaining.push(drop);
    }
    state.drops = remaining;
  }

  private spawnWave(state: State, index: number, rng: PRNG): void {
    const bal = this.balance;
    const isBoss = index > 0 && index % bal.bossEveryNWaves === 0;
    state.wave = {
      index,
      mode: isBoss ? "MAIN_BOSS" : "FORMATION",
      patternId: rng.rangeFixed(0, 2),
      phaseTick: 0,
      speedPermille: 1000,
      hpScalePermille: 1000,
      chickens: [],
      diveChickenId: -1,
      graceUntilTick: 0,
      endTick: 0,
    };
    if (isBoss) {
      const bossIndex = Math.floor(index / bal.bossEveryNWaves) - 1;
      const hp = bal.bossBaseHp + bossIndex * bal.bossHpPerBoss;
      state.boss = {
        kind: "MAIN", hp, maxHp: hp,
        x: Math.floor(this.map.x / 2), y: bal.bossYFixed, phase: 0,
        speedPermille: 1000, nextFireTick: 0, burstLeft: 0,
        segSeed: hash32(this.config.seed, index),
      };
      return;
    }
    const hp = bal.chickenBaseHp + (index - 1) * bal.chickenHpPerWave;
    for (let row = 0; row < bal.formationRows; row++) {
      for (let col = 0; col < bal.formationCols; col++) {
        state.wave.chickens.push({ id: state.nextEntityId++, slotCol: col, slotRow: row, hp, k: 0 });
      }
    }
  }

  /** Shared defeat when every player is out of lives; the campaign's VICTORY is
   *  set by reduce (4B-6). `??=` lets a same-tick VICTORY win the race. */
  protected isGameOver(state: State): boolean {
    if (state.players.length > 0 && state.players.every(p => p.lives <= 0)) {
      state.outcome ??= "DEFEAT";
    }
    return state.outcome !== null;
  }
}

export const chickenInvadersServer: ServerGameModule<State, Input, Balance> = {
  manifest,
  createEngine: (config: RoomInitConfig<Balance>) => new ChickenInvadersEngine(config),
  inputSchema: ChickenInvadersInputSchema,
  createBot: createChickenBot,
  // RAM-stats seam (ROADMAP 4B-2): score + wave reached, read-only over state.
  extractResult: (state) =>
    state.players.map(p => ({ playerId: p.playerId, score: p.score, level: state.wave.index })),
};
