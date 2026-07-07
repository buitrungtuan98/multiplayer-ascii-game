import type { PRNG } from "@ascii-game/core-math";
import { BaseGameEngine, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type { BaseGameState, GameDifficulty, PlayerMetadata, RoomInitConfig, Seat } from "@ascii-game/shared-types";
import type {
  ChickenInvadersBalance, ChickenInvadersClientInput, ChickenInvadersStateV3,
  ChickenPlayer, ChickenSlot, ChickenWave,
} from "@ascii-game/shared-types/games/chicken-invaders";
import { ChickenInvadersInputSchema } from "@ascii-game/shared-types/schemas/chicken-invaders";
import { mulPermille, scaledPhase, crossedPeriod } from "@ascii-game/game-engine-sdk";
import {
  KIND, bossCooldown, bossSegments, eggFallSpeed, eggRateMicro, levelBaseHp, levelMode,
  slotKind, speedMult,
} from "./campaign";
import {
  addHeat, applyWeaponGift, canFire, coolGun, playerDamage, volleyOffsets,
} from "./weapons";
import { createChickenBot } from "./bot";
import { manifest } from "./manifest";
import { WEAPONS } from "@ascii-game/shared-types/games/chicken-invaders";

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

/** World position of a chicken slot (design §2: derived, never stored). The
 *  formation clock is scaled by wave.speedPermille (ROADMAP 4B-6): at 1000‰ this
 *  is identical to the pre-campaign behavior. */
export function chickenPos(
  slot: ChickenSlot, wave: ChickenWave, bal: Balance, map: { x: number; y: number },
): { x: number; y: number } {
  const phase = scaledPhase(wave.phaseTick, wave.speedPermille || 1000);
  const origin = formationOrigin(wave.patternId, phase, bal, map);
  const pos = {
    x: origin.x + slot.slotCol * bal.slotSpacingXFixed,
    y: origin.y + slot.slotRow * bal.slotSpacingYFixed,
  };
  if (wave.patternId === PATTERN.DIVE && slot.id === wave.diveChickenId) {
    pos.y += diveOffset(phase, bal);
  }
  return pos;
}

/** Difficulty preset = a small set of integer/permille multipliers (ROADMAP 4B+).
 *  NORMAL is the reference tuning: every knob is an identity operation
 *  (mulPermille(x, 1000) === x, livesDelta 0), so a NORMAL room reproduces the
 *  original code path byte-for-byte and the golden master needs no re-pin. Only
 *  EASY/HARD deviate. Difficulty is config-resident (like startLevel/balance): the
 *  server reconstructs it from Redis gameOptions and the golden round-trip re-supplies
 *  it via config, so reduce stays a pure function of (state, inputs, config). */
export interface DifficultyProfile {
  enemyHpPermille: number;          // × enemy durability (folded into wave.hpScalePermille)
  eggRatePermille: number;          // × formation egg fire chance (higher ⇒ more eggs)
  bossFireCooldownPermille: number; // × boss reload (lower ⇒ fires faster)
  livesDelta: number;               // + starting lives (clamped to [1, livesMax])
}

export const DIFFICULTY: Record<GameDifficulty, DifficultyProfile> = {
  EASY:   { enemyHpPermille: 650,  eggRatePermille: 600,  bossFireCooldownPermille: 1400, livesDelta: 1 },
  NORMAL: { enemyHpPermille: 1000, eggRatePermille: 1000, bossFireCooldownPermille: 1000, livesDelta: 0 },
  HARD:   { enemyHpPermille: 1450, eggRatePermille: 1450, bossFireCooldownPermille: 700,  livesDelta: -1 },
};

export class ChickenInvadersEngine extends BaseGameEngine<State, Input, Balance> {
  private get balance(): Balance {
    return this.config.balance;
  }
  private get map(): { x: number; y: number } {
    return this.config.mapDimensions ?? { x: 80000, y: 50000 };
  }
  /** Config-resident difficulty knobs (NORMAL when unset ⇒ identity path). */
  private get diff(): DifficultyProfile {
    return DIFFICULTY[this.config.gameOptions?.difficulty ?? "NORMAL"];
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
      // Difficulty adjusts starting lives (NORMAL delta 0 ⇒ balance.livesStart).
      lives: Math.max(1, Math.min(this.balance.livesMax, this.balance.livesStart + this.diff.livesDelta)),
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
    // Checkpoint resume (ROADMAP 4B-4/6): clamp the requested start level 1..cap.
    const requested = Math.floor(this.config.gameOptions?.startLevel ?? 1);
    const level = Math.max(1, Math.min(this.balance.campaignLevels, requested || 1));
    this.spawnLevel(state, level, 0, rng);
  }

  /** Living players (used for co-op HP scaling). */
  private aliveCount(state: State): number {
    return state.players.filter(p => p.lives > 0).length;
  }

  protected validateGameInput(_p: PlayerMetadata, input: Input, state: State): boolean {
    const me = state.players.find(p => p.playerId === input.playerId);
    return !!me && me.lives > 0;
  }

  protected reduce(state: State, inputs: Input[], tick: number, rng: PRNG): State {
    const bal = this.balance;
    const map = this.map;

    // Tesla arcs are render-only and rebuilt from scratch each tick (else state
    // would grow without bound). Cleared before any fire this tick populates it.
    if (state.arcs.length > 0) state.arcs = [];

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
        this.performFire(state, me, tick, rng);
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
      const fired = p.autoFire ? this.performFire(state, p, tick, rng) : false;
      if (!fired) coolGun(p, tick, bal); // idle guns bleed heat
    }

    // 2) Level lifecycle: grace → next level; the formation clock advances.
    const w = state.wave;
    if (w.graceUntilTick > 0) {
      if (tick >= w.graceUntilTick) this.spawnLevel(state, w.index + 1, tick, rng);
    } else {
      w.phaseTick++;
      // DIVE (or DIVER kinds): pick the next diver at each scaled-clock boundary.
      if (w.chickens.length > 0
        && (w.patternId === PATTERN.DIVE || w.chickens.some(c => c.k === KIND.DIVER))
        && crossedPeriod(w.phaseTick, w.speedPermille, bal.divePeriodTicks)) {
        const pool = w.patternId === PATTERN.DIVE
          ? w.chickens
          : w.chickens.filter(c => c.k === KIND.DIVER);
        if (pool.length > 0) w.diveChickenId = pool[rng.rangeFixed(0, pool.length - 1)].id;
      }
    }

    // 3) Enemy fire + hazards, per mode.
    if (w.mode === "BONUS_METEOR") this.stepMeteorSpawns(state, tick, rng);
    else if (w.mode === "BONUS_GIFT") this.stepGiftRain(state, tick, rng);
    else {
      this.layFormationEggs(state, tick, rng);
      if (state.boss) this.stepBoss(state, tick, rng);
    }

    // 4) Projectiles + hazards fly; collisions resolve.
    this.stepShots(state, rng);
    this.stepMeteors(state, tick, rng);
    this.stepEggs(state, tick);
    this.stepDrops(state, tick);

    // 5) Level completion.
    if (w.graceUntilTick === 0 && w.index > 0) {
      const cleared = w.mode === "BONUS_METEOR" || w.mode === "BONUS_GIFT"
        ? tick >= w.endTick
        : w.chickens.length === 0 && state.boss === null;
      if (cleared) {
        state.meteors = [];
        if (w.index >= bal.campaignLevels) state.outcome ??= "VICTORY"; // final boss down
        else w.graceUntilTick = tick + bal.waveGraceTicks;
      }
    }

    return state;
  }

  /** Formation egg-laying: per chicken, per tick, a per-kind micro-rate roll.
   *  SHOOTER kinds fire eggs aimed at the nearest living player. PHANTOM kinds
   *  don't fire (and can't be hit) while phased out. */
  private layFormationEggs(state: State, tick: number, rng: PRNG): void {
    const bal = this.balance;
    const map = this.map;
    const fall = eggFallSpeed(state.wave.index, bal);
    for (const slot of state.wave.chickens) {
      if (slot.k === KIND.PHANTOM && !this.phantomVisible(state.wave, tick)) continue;
      // The roll is drawn first (RNG order fixed), then compared to the difficulty-
      // scaled fire rate. NORMAL ⇒ ×1000 (identity); HARD lays more eggs, EASY fewer.
      const rate = mulPermille(eggRateMicro(state.wave.index, slot.k, bal), this.diff.eggRatePermille);
      if (rng.rangeFixed(0, 999_999) >= rate) continue;
      const pos = chickenPos(slot, state.wave, bal, map);
      const egg: State["eggs"][number] = { id: state.nextEntityId++, x: pos.x, y: pos.y };
      const kind = bal.enemyKinds[slot.k];
      if (slot.k === KIND.SHOOTER && kind?.aimedVxMaxFixed) {
        const vx = this.aimVx(state, pos.x, pos.y, fall, kind.aimedVxMaxFixed);
        if (vx !== 0) egg.vx = vx;
      }
      state.eggs.push(egg);
    }
  }

  /** PHANTOM visibility cycle on the scaled clock: visible for N, hidden for M. */
  private phantomVisible(wave: ChickenWave, _tick: number): boolean {
    const bal = this.balance;
    const period = bal.phantomVisibleTicks + bal.phantomHiddenTicks;
    const p = scaledPhase(wave.phaseTick, wave.speedPermille) % period;
    return p < bal.phantomVisibleTicks;
  }

  /** Horizontal egg velocity to intercept the nearest living player's column. */
  private aimVx(state: State, sx: number, sy: number, fall: number, cap: number): number {
    let best: ChickenPlayer | null = null;
    let bestDx = Infinity;
    for (const p of state.players) {
      if (p.lives <= 0 || p.respawnUntil > state.tick) continue;
      const dx = Math.abs(p.x - sx);
      if (dx < bestDx) { bestDx = dx; best = p; }
    }
    if (!best) return 0;
    const ticksToFall = Math.max(1, Math.floor((this.balance.shipYFixed - sy) / fall));
    const vx = Math.floor((best.x - sx) / ticksToFall);
    return Math.max(-cap, Math.min(cap, vx));
  }

  /** Boss stepping: scaled sweep, segmented body (weak point moves with hp),
   *  explicit-cooldown fire. MAIN below 50% hp switches to a spread pattern and
   *  sweeps/fires faster (enrage is DERIVED from hp — never a stored flag). */
  /** Boss reload ticks scaled by the difficulty cooldown multiplier
   *  (NORMAL ⇒ ×1000, identical to the raw campaign cooldown). */
  private bossReload(baseTicks: number, level: number): number {
    return mulPermille(bossCooldown(level, baseTicks, this.balance), this.diff.bossFireCooldownPermille);
  }

  private stepBoss(state: State, tick: number, rng: PRNG): void {
    const bal = this.balance;
    const map = this.map;
    const boss = state.boss!;
    const enraged = boss.kind === "MAIN" && boss.hp * 2 <= boss.maxHp;
    const sweepSpeed = enraged ? mulPermille(boss.speedPermille, bal.mainBossEnrageSpeedPermille) : boss.speedPermille;
    boss.phase++;
    const sweepPhase = scaledPhase(boss.phase, sweepSpeed);
    boss.x = Math.floor(map.x / 2)
      + triangleWave(sweepPhase, Math.floor(bal.wheelPeriodTicks * 5 / 3), Math.floor(map.x / 3));

    if (tick < boss.nextFireTick) return;
    const fromX = this.bossWeakX(boss); // eggs erupt from the weak point's column
    if (boss.kind === "MINI") {
      const egg: State["eggs"][number] = { id: state.nextEntityId++, x: fromX, y: boss.y };
      const vx = this.aimVx(state, fromX, boss.y, eggFallSpeed(state.wave.index, bal), bal.bossAimedVxMaxFixed);
      if (vx !== 0) egg.vx = vx;
      state.eggs.push(egg);
      boss.nextFireTick = tick + this.bossReload(bal.miniBossFireBaseTicks, state.wave.index);
      return;
    }
    // MAIN
    if (enraged) {
      const half = Math.floor(bal.mainBossSpreadCount / 2);
      for (let i = -half; i <= half; i++) {
        const vx = i * bal.mainBossSpreadVxStepFixed;
        const egg: State["eggs"][number] = { id: state.nextEntityId++, x: fromX, y: boss.y };
        if (vx !== 0) egg.vx = vx;
        state.eggs.push(egg);
      }
      const cd = Math.max(bal.minEnemyFireCooldownTicks,
        mulPermille(this.bossReload(bal.mainBossFireBaseTicks, state.wave.index), bal.mainBossEnrageCooldownPermille));
      boss.nextFireTick = tick + cd;
    } else {
      const egg: State["eggs"][number] = { id: state.nextEntityId++, x: fromX, y: boss.y };
      const vx = this.aimVx(state, fromX, boss.y, eggFallSpeed(state.wave.index, bal), bal.bossAimedVxMaxFixed);
      if (vx !== 0) egg.vx = vx;
      state.eggs.push(egg);
      if (boss.burstLeft > 1) {
        boss.burstLeft--;
        boss.nextFireTick = tick + bal.mainBossBurstGapTicks;
      } else {
        boss.burstLeft = bal.mainBossBurstSize;
        boss.nextFireTick = tick + this.bossReload(bal.mainBossFireBaseTicks, state.wave.index);
      }
    }
    void rng;
  }

  /** Screen-x of the boss's current weak segment (its firing column). */
  private bossWeakX(boss: NonNullable<State["boss"]>): number {
    const bal = this.balance;
    const { weakIndex } = bossSegments(Math.floor((boss.hp * 1000) / boss.maxHp), boss.segSeed, bal);
    if (weakIndex < 0) return boss.x;
    const col = weakIndex % bal.bossSegCols;
    const spanW = (bal.bossSegCols - 1) * 2000;
    return boss.x + col * 2000 - Math.floor(spanW / 2);
  }

  /** Bonus meteor spawns on a scaled cadence at random columns. */
  private stepMeteorSpawns(state: State, tick: number, rng: PRNG): void {
    const bal = this.balance;
    const period = Math.max(24, Math.floor((bal.meteorSpawnBaseTicks * 1000) / speedMult(state.wave.index, bal)));
    if (crossedPeriod(state.wave.phaseTick, 1000, period)) {
      const hp = mulPermille(levelBaseHp(state.wave.index, bal), bal.meteorHpPermille);
      const vx = rng.rangeFixed(-bal.meteorVxJitterFixed, bal.meteorVxJitterFixed);
      const meteor: State["meteors"][number] = {
        id: state.nextEntityId++,
        x: rng.rangeFixed(2000, this.map.x - 2000),
        y: 0,
        hp,
      };
      if (vx !== 0) meteor.vx = vx;
      state.meteors.push(meteor);
    }
  }

  /** Bonus gift-rain: on a cadence, drop a random pickup at a random column. */
  private stepGiftRain(state: State, _tick: number, rng: PRNG): void {
    const bal = this.balance;
    if (!crossedPeriod(state.wave.phaseTick, 1000, bal.giftRainPeriodTicks)) return;
    const roll = rng.rangeFixed(0, 999);
    const r = bal.giftRainRatesPermille;
    const x = rng.rangeFixed(2000, this.map.x - 2000);
    if (roll < r.gift) this.pushDrop(state, x, 0, "GIFT", WEAPONS[rng.rangeFixed(0, WEAPONS.length - 1)]);
    else if (roll < r.gift + r.food) this.pushDrop(state, x, 0, "FOOD");
    else if (roll < r.gift + r.food + r.missile) this.pushDrop(state, x, 0, "MISSILE");
    else if (roll < r.gift + r.food + r.missile + r.shield) this.pushDrop(state, x, 0, "SHIELD");
  }

  /** Fire the player's current weapon, applying cooldown + heat/overheat. Returns
   *  true iff a volley actually went out (so the caller can cool an idle gun). */
  private performFire(state: State, me: ChickenPlayer, tick: number, rng: PRNG): boolean {
    const bal = this.balance;
    if (!canFire(me, tick)) return false;
    const spec = bal.weapons[me.weaponType];
    const lvl = me.weaponLevel - 1;
    me.fireCooldownUntil = tick + spec.cooldown[lvl];
    const dmg = playerDamage(spec.damage[lvl], state.wave.index, bal);
    const y = bal.shipYFixed - 2000;

    if (me.weaponType === "BLASTER") {
      for (const off of volleyOffsets(spec.pellets![lvl], spec.offsetStepFixed!)) {
        state.playerShots.push({ id: state.nextEntityId++, ownerId: me.playerId, x: me.x + off, y, dmg });
      }
    } else if (me.weaponType === "SPREAD") {
      for (const vx of volleyOffsets(spec.pellets![lvl], spec.vxStepFixed!)) {
        const shot: State["playerShots"][number] = { id: state.nextEntityId++, ownerId: me.playerId, x: me.x, y, dmg };
        if (vx !== 0) shot.vx = vx;
        state.playerShots.push(shot);
      }
    } else if (me.weaponType === "LASER") {
      state.playerShots.push({
        id: state.nextEntityId++, ownerId: me.playerId, x: me.x, y, dmg,
        vy: -spec.vyFixed!, pierceLeft: spec.pierce![lvl],
      });
    } else { // TESLA — hitscan chain, resolved immediately
      this.fireTesla(state, me, dmg, spec.chain![lvl], spec.rangeFixed!, spec.chainRadiusFixed!, tick, rng);
    }

    addHeat(me, spec.heatPerShot[lvl], tick, bal);
    return true;
  }

  /** TESLA: snap to the nearest enemy in range, then chain to the nearest un-hit
   *  enemy within the hop radius, up to `chain` hops. Damage lands immediately;
   *  arcs go to state.arcs for the client. Uses the engine's own kill paths so
   *  score + drops match the projectile weapons. */
  private fireTesla(
    state: State, me: ChickenPlayer, dmg: number, chain: number, range: number, hopRadius: number, tick: number, rng: PRNG,
  ): void {
    const bal = this.balance;
    const map = this.map;
    let fromX = me.x, fromY = bal.shipYFixed;
    const hitChickens = new Set<number>();
    let hitBoss = false;
    const hitMeteors = new Set<number>();

    // Pre-calculate formation origin and phase for the whole tick
    const phase = scaledPhase(state.wave.phaseTick, state.wave.speedPermille || 1000);
    const origin = formationOrigin(state.wave.patternId, phase, bal, map);
    const isDive = state.wave.patternId === PATTERN.DIVE;
    const curDiveOffset = isDive ? diveOffset(phase, bal) : 0;

    for (let n = 0; n <= chain; n++) {
      let best: { x: number; y: number; kind: "chick" | "boss" | "meteor"; ref: ChickenSlot | { id: number } } | null = null;
      let bestD = n === 0 ? range * range : hopRadius * hopRadius;
      for (const slot of state.wave.chickens) {
        if (hitChickens.has(slot.id)) continue;
        if (slot.k === KIND.PHANTOM && !this.phantomVisible(state.wave, tick)) continue;

        // Inline position calculation to avoid {x, y} object allocation
        const cx = origin.x + slot.slotCol * bal.slotSpacingXFixed;
        const cy = origin.y + slot.slotRow * bal.slotSpacingYFixed + (isDive && slot.id === state.wave.diveChickenId ? curDiveOffset : 0);

        const d = (cx - fromX) ** 2 + (cy - fromY) ** 2;
        if (d <= bestD) { bestD = d; best = { x: cx, y: cy, kind: "chick", ref: slot }; }
      }
      if (state.boss && !hitBoss) {
        const d = (state.boss.x - fromX) ** 2 + (state.boss.y - fromY) ** 2;
        if (d <= bestD) { bestD = d; best = { x: state.boss.x, y: state.boss.y, kind: "boss", ref: { id: -1 } }; }
      }
      for (const m of state.meteors) {
        if (hitMeteors.has(m.id)) continue;
        const d = (m.x - fromX) ** 2 + (m.y - fromY) ** 2;
        if (d <= bestD) { bestD = d; best = { x: m.x, y: m.y, kind: "meteor", ref: m }; }
      }
      if (!best) break;
      state.arcs.push({ x1: fromX, y1: fromY, x2: best.x, y2: best.y });
      if (best.kind === "chick") {
        const slot = best.ref as ChickenSlot;
        hitChickens.add(slot.id);
        slot.hp -= dmg;
        if (slot.hp <= 0) {
          if (state.wave.diveChickenId === slot.id) state.wave.diveChickenId = -1;
          this.onChickenKilled(state, me.playerId, best.x, best.y, slot.k, rng);
        }
      } else if (best.kind === "boss" && state.boss) {
        hitBoss = true;
        state.boss.hp -= mulPermille(dmg, bal.bossBodyHitPermille);
        if (state.boss.hp <= 0) {
          me.score += state.boss.kind === "MINI" ? bal.scoreTable.miniBoss : bal.scoreTable.boss;
          state.boss = null;
        }
      } else if (best.kind === "meteor") {
        const m = best.ref as { id: number };
        hitMeteors.add(m.id);
        const meteor = state.meteors.find(x => x.id === m.id);
        if (meteor) {
          meteor.hp -= dmg;
          if (meteor.hp <= 0) {
            me.score += bal.scoreTable.food;
          }
        }
      }
      fromX = best.x; fromY = best.y;
    }
  }

  /** USE_MISSILE: clears every egg and blasts everything on screen (design §3).
   *  Kills score normally but rolls no drops — no drop storms. */
  private performMissile(state: State, me: ChickenPlayer): void {
    if (me.missiles <= 0) return;
    me.missiles--;
    state.eggs = [];
    const bal = this.balance;
    const survivors: ChickenSlot[] = [];
    for (const slot of state.wave.chickens) {
      slot.hp -= bal.missileDamage;
      if (slot.hp > 0) survivors.push(slot);
      else me.score += bal.enemyKinds[slot.k]?.score ?? bal.scoreTable.chicken;
    }
    state.wave.chickens = survivors;
    state.meteors = state.meteors.filter(m => {
      m.hp -= bal.missileDamage;
      if (m.hp > 0) return true;
      me.score += bal.scoreTable.food;
      return false;
    });
    if (state.boss) {
      state.boss.hp -= bal.missileDamage;
      if (state.boss.hp <= 0) {
        me.score += state.boss.kind === "MINI" ? bal.scoreTable.miniBoss : bal.scoreTable.boss;
        state.boss = null;
      }
    }
  }

  private stepShots(state: State, rng: PRNG): void {
    const bal = this.balance;
    const map = this.map;
    const hit2 = bal.shotHitRadiusFixed * bal.shotHitRadiusFixed;
    const meteorHit2 = bal.meteorHitRadiusFixed * bal.meteorHitRadiusFixed;
    let writeIdx = 0;

    // Pre-calculate formation origin and phase for the whole tick
    const phase = scaledPhase(state.wave.phaseTick, state.wave.speedPermille || 1000);
    const origin = formationOrigin(state.wave.patternId, phase, bal, map);
    const isDive = state.wave.patternId === PATTERN.DIVE;
    const curDiveOffset = isDive ? diveOffset(phase, bal) : 0;

    for (const shot of state.playerShots) {
      shot.y += shot.vy ?? -bal.shotSpeedFixed;
      shot.x += shot.vx ?? 0;
      if (shot.y < 0 || shot.y > map.y || shot.x < 0 || shot.x > map.x) continue;

      let consumed = false;
      for (const slot of state.wave.chickens) {
        if (slot.hp <= 0) continue; // already killed this tick
        if (slot.k === KIND.PHANTOM && !this.phantomVisible(state.wave, state.tick)) continue;
        if (slot.id === shot.lastHitId) continue; // pierced through already

        // Inline position calculation to avoid {x, y} object allocation per shot/chicken
        const cx = origin.x + slot.slotCol * bal.slotSpacingXFixed;
        const cy = origin.y + slot.slotRow * bal.slotSpacingYFixed + (isDive && slot.id === state.wave.diveChickenId ? curDiveOffset : 0);

        const dx = cx - shot.x;
        const dy = cy - shot.y;
        if (dx * dx + dy * dy <= hit2) {
          slot.hp -= shot.dmg;
          if (slot.hp <= 0) {
            if (state.wave.diveChickenId === slot.id) state.wave.diveChickenId = -1;
            this.onChickenKilled(state, shot.ownerId, cx, cy, slot.k, rng);
          }
          if (this.pierceOrConsume(shot, slot.id)) { consumed = true; }
          break;
        }
      }
      if (!consumed) {
        for (const m of state.meteors) {
          if (m.hp <= 0) continue; // already killed this tick
          if (m.id === shot.lastHitId) continue;
          const dx = m.x - shot.x;
          const dy = m.y - shot.y;
          if (dx * dx + dy * dy <= meteorHit2) {
            m.hp -= shot.dmg;
            if (m.hp <= 0) {
              const killer = state.players.find(p => p.playerId === shot.ownerId);
              if (killer) killer.score += bal.scoreTable.food;
              this.rollDrop(state, m.x, m.y, bal.meteorDropRatesPermille, rng);
            }
            if (this.pierceOrConsume(shot, m.id)) { consumed = true; }
            break;
          }
        }
      }
      if (!consumed && state.boss) consumed = this.hitBoss(state, shot);
      if (!consumed) state.playerShots[writeIdx++] = shot;
    }
    state.playerShots.length = writeIdx;

    // Deferred cleanup (O(n) instead of O(n*m))
    // ⚡ Bolt: removed per-hit filtering to save GC allocation in the hot path.
    let cw = 0;
    for (let i = 0; i < state.wave.chickens.length; i++) {
      if (state.wave.chickens[i].hp > 0) state.wave.chickens[cw++] = state.wave.chickens[i];
    }
    state.wave.chickens.length = cw;

    let mw = 0;
    for (let i = 0; i < state.meteors.length; i++) {
      if (state.meteors[i].hp > 0) state.meteors[mw++] = state.meteors[i];
    }
    state.meteors.length = mw;
  }

  /** Boss segment collision (ROADMAP 4B-6): a shot only lands on a segment that
   *  is still intact (holes let shots through), the weak segment takes bonus
   *  damage, others take reduced. */
  private hitBoss(state: State, shot: State["playerShots"][number]): boolean {
    const bal = this.balance;
    const boss = state.boss!;
    const { alive, weakIndex } = bossSegments(Math.floor((boss.hp * 1000) / boss.maxHp), boss.segSeed, bal);
    const spanW = (bal.bossSegCols - 1) * 2000;
    const spanH = (bal.bossSegRows - 1) * 2000;
    const segHalf = 1200;
    for (let i = 0; i < alive.length; i++) {
      if (!alive[i]) continue;
      const col = i % bal.bossSegCols;
      const row = Math.floor(i / bal.bossSegCols);
      const sx = boss.x + col * 2000 - Math.floor(spanW / 2);
      const sy = boss.y + row * 2000 - Math.floor(spanH / 2);
      if (Math.abs(sx - shot.x) <= segHalf && Math.abs(sy - shot.y) <= segHalf) {
        const mult = i === weakIndex ? bal.bossWeakHitPermille : bal.bossBodyHitPermille;
        boss.hp -= mulPermille(shot.dmg, mult);
        if (boss.hp <= 0) {
          const owner = state.players.find(p => p.playerId === shot.ownerId);
          if (owner) owner.score += boss.kind === "MINI" ? bal.scoreTable.miniBoss : bal.scoreTable.boss;
          state.boss = null;
        }
        return this.pierceOrConsume(shot, -1);
      }
    }
    return false;
  }

  /** LASER pierce bookkeeping: decrement pierce, remember the last hit id to
   *  avoid re-hitting the same entity while overlapping. Returns true if the shot
   *  is consumed (should stop). */
  private pierceOrConsume(shot: State["playerShots"][number], hitId: number): boolean {
    const pierce = (shot.pierceLeft ?? 1) - 1;
    if (pierce > 0) {
      shot.pierceLeft = pierce;
      shot.lastHitId = hitId;
      return false;
    }
    return true;
  }

  private onChickenKilled(
    state: State, killerId: string, x: number, y: number, kind: number, rng: PRNG,
  ): void {
    const bal = this.balance;
    const killer = state.players.find(p => p.playerId === killerId);
    if (killer) killer.score += bal.enemyKinds[kind]?.score ?? bal.scoreTable.chicken;
    this.rollDrop(state, x, y, bal.dropRatesPermille, rng);
  }

  /** Shared drop roll: gift / food / missile at the given rates (permille). A GIFT
   *  carries a PRNG-chosen weapon type (ROADMAP 4B-7). */
  private rollDrop(
    state: State, x: number, y: number,
    rates: { gift: number; food: number; missile: number }, rng: PRNG,
  ): void {
    const roll = rng.rangeFixed(0, 999);
    if (roll < rates.gift) this.pushDrop(state, x, y, "GIFT", WEAPONS[rng.rangeFixed(0, WEAPONS.length - 1)]);
    else if (roll < rates.gift + rates.food) this.pushDrop(state, x, y, "FOOD");
    else if (roll < rates.gift + rates.food + rates.missile) this.pushDrop(state, x, y, "MISSILE");
  }

  private pushDrop(
    state: State, x: number, y: number, kind: State["drops"][number]["kind"], weaponType?: State["drops"][number]["weaponType"],
  ): void {
    const drop: State["drops"][number] = { id: state.nextEntityId++, x, y, kind };
    if (weaponType) drop.weaponType = weaponType;
    state.drops.push(drop);
  }

  /** Meteor hazards (bonus rounds): fall + drift, and hit ships like eggs do. */
  private stepMeteors(state: State, tick: number, _rng: PRNG): void {
    if (state.meteors.length === 0) return;
    const bal = this.balance;
    const map = this.map;
    const hit2 = bal.shipHitRadiusFixed * bal.shipHitRadiusFixed;
    let writeIdx = 0;
    for (const m of state.meteors) {
      m.y += bal.meteorFallSpeedFixed;
      m.x = Math.max(0, Math.min(map.x, m.x + (m.vx ?? 0)));
      if (m.y > map.y) continue;
      let hit = false;
      for (const p of state.players) {
        if (p.lives <= 0 || p.respawnUntil > tick || p.shieldUntil > tick) continue;
        const dx = p.x - m.x;
        const dy = bal.shipYFixed - m.y;
        if (dx * dx + dy * dy <= hit2) { hit = true; this.hurtPlayer(p, tick); break; }
      }
      if (!hit) state.meteors[writeIdx++] = m;
    }
    state.meteors.length = writeIdx;
  }

  /** A ship taking a hit: lose a life + a weapon level, gain respawn invuln, and
   *  drop held intent on final death. Shared by eggs and meteors. */
  private hurtPlayer(p: ChickenPlayer, tick: number): void {
    const bal = this.balance;
    p.lives--;
    p.weaponLevel = Math.max(1, p.weaponLevel - 1) as ChickenPlayer["weaponLevel"];
    p.respawnUntil = tick + bal.respawnTicks;
    if (p.lives <= 0) { p.heldDir = 0; p.moveTargetX = -1; p.autoFire = false; }
  }

  private stepEggs(state: State, tick: number): void {
    const bal = this.balance;
    const map = this.map;
    const hit2 = bal.shipHitRadiusFixed * bal.shipHitRadiusFixed;
    let writeIdx = 0;

    for (const egg of state.eggs) {
      egg.y += bal.eggFallSpeedFixed;
      egg.x += egg.vx ?? 0;
      if (egg.y > map.y || egg.x < 0 || egg.x > map.x) continue;

      let smashed = false;
      for (const p of state.players) {
        // out / respawn-invulnerable / shielded all pass through
        if (p.lives <= 0 || p.respawnUntil > tick || p.shieldUntil > tick) continue;
        const dx = p.x - egg.x;
        const dy = bal.shipYFixed - egg.y;
        if (dx * dx + dy * dy <= hit2) {
          smashed = true;
          this.hurtPlayer(p, tick);
          break;
        }
      }
      if (!smashed) state.eggs[writeIdx++] = egg;
    }
    state.eggs.length = writeIdx;
  }

  private stepDrops(state: State, tick: number): void {
    const bal = this.balance;
    const map = this.map;
    const pick2 = bal.dropPickupRadiusFixed * bal.dropPickupRadiusFixed;
    let writeIdx = 0;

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
          this.applyPickup(p, drop, tick);
          break;
        }
      }
      if (!caught) state.drops[writeIdx++] = drop;
    }
    state.drops.length = writeIdx;
  }

  /** Pickup effects. GIFT weapon-type switch/level semantics land in 4B-7; here a
   *  GIFT bumps the level. FOOD accumulates toward missile/life thresholds; SHIELD
   *  grants timed invulnerability (guns stay hot). */
  private applyPickup(p: ChickenPlayer, drop: State["drops"][number], tick: number): void {
    const bal = this.balance;
    if (drop.kind === "GIFT") {
      applyWeaponGift(p, drop.weaponType); // same type → +level, different → switch keep level
    } else if (drop.kind === "FOOD") {
      p.food++;
      p.score += bal.scoreTable.food;
      if (p.food % bal.foodPerMissile === 0) p.missiles = Math.min(bal.missilesMax, p.missiles + 1);
      if (p.food % bal.foodPerLife === 0) p.lives = Math.min(bal.livesMax, p.lives + 1);
    } else if (drop.kind === "SHIELD") {
      p.shieldUntil = tick + bal.shieldTicks;
    } else {
      p.missiles = Math.min(bal.missilesMax, p.missiles + 1);
    }
  }

  /** Build the level's screen (ROADMAP 4B-6): formation of mixed kinds, a mini or
   *  main boss, or a bonus round — all derived from the level index. */
  private spawnLevel(state: State, index: number, tick: number, rng: PRNG): void {
    const bal = this.balance;
    const mode = levelMode(index, bal);
    const speed = speedMult(index, bal);
    // Co-op HP scale, then folded with the difficulty durability multiplier — one
    // permille stamped into wave.hpScalePermille that scales grunts, kinds, escorts
    // and bosses alike (all derived from gruntHp). NORMAL ⇒ ×1000 (identity).
    const coop = mulPermille(
      1000 + bal.coopHpPerExtraPlayerPermille * Math.max(0, this.aliveCount(state) - 1),
      this.diff.enemyHpPermille,
    );
    state.wave = {
      index, mode,
      patternId: rng.rangeFixed(0, 2),
      phaseTick: 0,
      speedPermille: speed,
      hpScalePermille: coop,
      chickens: [],
      diveChickenId: -1,
      graceUntilTick: 0,
      endTick: (mode === "BONUS_METEOR" || mode === "BONUS_GIFT") ? tick + bal.bonusDurationTicks : 0,
    };
    state.boss = null;
    state.meteors = [];

    const gruntHp = mulPermille(levelBaseHp(index, bal), coop);
    const kindHp = (k: number) => mulPermille(gruntHp, bal.enemyKinds[k]?.hpPermille ?? 1000);

    if (mode === "MAIN_BOSS" || mode === "MINI_BOSS") {
      const mult = mode === "MAIN_BOSS" ? bal.mainBossHpMultPermille : bal.miniBossHpMultPermille;
      const hp = mulPermille(gruntHp, mult);
      state.boss = {
        kind: mode === "MAIN_BOSS" ? "MAIN" : "MINI",
        hp, maxHp: hp,
        x: Math.floor(this.map.x / 2), y: bal.bossYFixed, phase: 0,
        speedPermille: speed, nextFireTick: tick + 60, burstLeft: bal.mainBossBurstSize,
        segSeed: hash32(this.config.seed, index),
      };
      // Mini-bosses bring a grunt escort row so the beat isn't an empty duel.
      if (mode === "MINI_BOSS") {
        for (let row = 0; row < bal.miniBossEscortRows; row++) {
          for (let col = 0; col < bal.formationCols; col++) {
            state.wave.chickens.push({ id: state.nextEntityId++, slotCol: col, slotRow: row, hp: gruntHp, k: KIND.GRUNT });
          }
        }
      }
      return;
    }

    if (mode === "BONUS_METEOR" || mode === "BONUS_GIFT") return; // spawns happen on cadence in reduce

    // FORMATION: mixed kinds, deterministic placement.
    for (let row = 0; row < bal.formationRows; row++) {
      for (let col = 0; col < bal.formationCols; col++) {
        const k = slotKind(index, row, col, bal);
        state.wave.chickens.push({ id: state.nextEntityId++, slotCol: col, slotRow: row, hp: kindHp(k), k });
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
