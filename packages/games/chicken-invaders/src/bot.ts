// Chicken Invaders wingman (docs/BOTS.md §2.4). Enemies/waves/bosses/meteors are
// ENGINE content; the bot is just another ship. Per decision tick (ROADMAP 4B-6/7
// aware — projected aimed eggs, meteors, phantom visibility, overheat pacing):
//   1. DODGE override — a falling hazard whose PROJECTED x reaches our column ⇒
//      roll the per-difficulty dodge permille and move away.
//   2. HUNT — move toward the nearest live target (visible enemy / boss / meteor
//      / drop in gift rounds), +aim jitter.
//   3. FIRE when roughly aligned, cold, and not near overheat.
//   4. Tier ≥ 2 spends a missile when the screen drowns in eggs.

import type {
  BotDifficulty, BotDifficultyProfile, DeterministicRng, IBotController,
  RoomInitConfig, Seat,
} from "@ascii-game/shared-types";
import type {
  ChickenInvadersBalance, ChickenInvadersClientInput, ChickenInvadersStateV3,
} from "@ascii-game/shared-types/games/chicken-invaders";
import { chickenPos } from "./engine";
import { KIND } from "./campaign";
import { manifest } from "./manifest";

const DODGE_PERMILLE: Record<string, number> = { EASY: 300, MEDIUM: 600, HARD: 850, INSANE: 990 };
const DODGE_RADIUS_FIXED = 4000;
const THREAT_WINDOW_Y = 20000;   // hazards this close (in y) to the ship row are threats
const AIM_TOLERANCE_FIXED = 3000;
const MISSILE_EGG_PANIC = 10;    // tier ≥ 2: this many eggs on screen ⇒ missile
const OVERHEAT_HOLD_PERMILLE = 850; // stop firing above this heat to avoid a lockout

/** Ticks for a faller at (x,y) moving vy to reach the ship row (≥1). */
function ticksToShip(y: number, vy: number, shipY: number): number {
  return Math.max(1, Math.floor((shipY - y) / Math.max(1, vy)));
}

/** PHANTOM visibility on the scaled clock — mirrors the engine so the bot won't
 *  waste shots on a phased-out phantom. */
function phantomVisible(state: ChickenInvadersStateV3, bal: ChickenInvadersBalance): boolean {
  const period = bal.phantomVisibleTicks + bal.phantomHiddenTicks;
  const phase = Math.floor((state.wave.phaseTick * (state.wave.speedPermille || 1000)) / 1000) % period;
  return phase < bal.phantomVisibleTicks;
}

export function createChickenBot(
  seat: Seat,
  difficulty: BotDifficulty,
  config: RoomInitConfig<ChickenInvadersBalance>,
): IBotController<ChickenInvadersStateV3, ChickenInvadersClientInput> {
  const profile: BotDifficultyProfile =
    manifest.config.botSupport?.profiles[difficulty]
    ?? manifest.config.botSupport!.profiles.EASY!;
  const dodgePermille = DODGE_PERMILLE[difficulty] ?? 300;
  const map = config.mapDimensions ?? manifest.config.mapDimensions!;
  const stagger = seat.seatId * 7;

  return {
    seatId: seat.seatId,
    playerId: seat.playerId,
    onTick(state: ChickenInvadersStateV3, tick: number, prng: DeterministicRng): ChickenInvadersClientInput[] {
      if (state.phase !== "PLAYING") return [];
      if ((tick + stagger) % profile.reactionDelayTicks !== 0) return [];
      const me = state.players.find(p => p.playerId === seat.playerId);
      if (!me || me.lives <= 0) return [];

      const bal = config.balance;
      const out: ChickenInvadersClientInput[] = [];

      // 1) Dodge the nearest hazard whose PROJECTED column reaches ours: eggs
      //    (aimed eggs carry vx) and falling meteors. Project x to the ship row.
      const hazardX = (x: number, vx: number, y: number, vy: number): number =>
        x + (vx || 0) * ticksToShip(y, vy, bal.shipYFixed);
      let threatX: number | null = null;
      let threatDist = DODGE_RADIUS_FIXED;
      for (const egg of state.eggs) {
        if (egg.y >= bal.shipYFixed || bal.shipYFixed - egg.y >= THREAT_WINDOW_Y) continue;
        const px = hazardX(egg.x, egg.vx ?? 0, egg.y, bal.eggFallSpeedFixed);
        const d = Math.abs(px - me.x);
        if (d < threatDist) { threatDist = d; threatX = px; }
      }
      for (const m of state.meteors) {
        if (m.y >= bal.shipYFixed || bal.shipYFixed - m.y >= THREAT_WINDOW_Y) continue;
        const px = hazardX(m.x, m.vx ?? 0, m.y, bal.meteorFallSpeedFixed);
        const d = Math.abs(px - me.x);
        if (d < threatDist) { threatDist = d; threatX = px; }
      }
      // Shielded ⇒ ignore hazards (invulnerable) and keep hunting.
      if (threatX !== null && me.shieldUntil <= tick && prng.rangeFixed(0, 999) < dodgePermille) {
        let dx: -1 | 1 = threatX >= me.x ? -1 : 1;
        if (me.x < 5000) dx = 1;
        if (me.x > map.x - 5000) dx = -1;
        out.push({ type: "MOVE", playerId: seat.playerId, dx });
        return out; // dodging preempts hunting this tick
      }

      // 2) Hunt the nearest live target by |Δx|: boss, then visible enemies, then
      //    meteors (bonus), then drops (gift rounds — go collect them).
      let targetX: number | null = null;
      if (state.boss) {
        targetX = state.boss.x;
      } else {
        let best = Infinity;
        const consider = (x: number) => { const d = Math.abs(x - me.x); if (d < best) { best = d; targetX = x; } };
        for (const slot of state.wave.chickens) {
          // Skip phantoms that are phased out (untargetable this instant).
          if (slot.k === KIND.PHANTOM && !phantomVisible(state, bal)) continue;
          consider(chickenPos(slot, state.wave, bal, map).x);
        }
        for (const m of state.meteors) consider(m.x);
        if (state.wave.mode === "BONUS_GIFT") for (const d of state.drops) consider(d.x);
      }

      if (targetX !== null) {
        const jittered = targetX + prng.rangeFixed(-profile.aimJitterFixed, profile.aimJitterFixed);
        const dx = jittered - me.x;
        if (Math.abs(dx) > AIM_TOLERANCE_FIXED) {
          out.push({ type: "MOVE", playerId: seat.playerId, dx: dx > 0 ? 1 : -1 });
        }
        // 3) Fire when aligned, cold, not overheating, and no gift round (nothing
        //    to shoot there). Mistakes hesitate instead.
        const canShoot = state.wave.mode !== "BONUS_GIFT"
          && me.fireCooldownUntil <= tick && me.respawnUntil <= tick
          && me.overheatUntil <= tick && me.heat < OVERHEAT_HOLD_PERMILLE;
        if (Math.abs(dx) <= AIM_TOLERANCE_FIXED + profile.aimJitterFixed
          && canShoot
          && prng.rangeFixed(0, 999) >= profile.mistakeRatePermille) {
          out.push({ type: "FIRE", playerId: seat.playerId });
        }
      }

      // 4) Panic missile (tier ≥ 2): when eggs flood, or a boss spread is raining.
      if (profile.strategyTier >= 2 && me.missiles > 0 && state.eggs.length >= MISSILE_EGG_PANIC) {
        out.push({ type: "USE_MISSILE", playerId: seat.playerId });
      }

      return out;
    },
  };
}
