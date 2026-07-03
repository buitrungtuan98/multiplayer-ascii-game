// Chicken Invaders wingman (docs/BOTS.md §2.4). Chickens/waves/bosses are ENGINE
// content; the bot is just another ship. Per decision tick:
//   1. DODGE override — an egg inside the threat window and close to our column ⇒
//      roll the per-difficulty dodge permille and move away.
//   2. HUNT — move toward the nearest chicken's (or boss's) column (+aim jitter).
//   3. FIRE when roughly aligned and the weapon is cold.
//   4. Tier ≥ 2 spends a missile when the screen drowns in eggs.

import type {
  BotDifficulty, BotDifficultyProfile, DeterministicRng, IBotController,
  RoomInitConfig, Seat,
} from "@ascii-game/shared-types";
import type {
  ChickenInvadersBalance, ChickenInvadersClientInput, ChickenInvadersStateV2,
} from "@ascii-game/shared-types/games/chicken-invaders";
import { chickenPos } from "./engine";
import { manifest } from "./manifest";

const DODGE_PERMILLE: Record<string, number> = { EASY: 300, MEDIUM: 600, HARD: 850, INSANE: 990 };
const DODGE_RADIUS_FIXED = 4000;
const THREAT_WINDOW_Y = 20000;   // eggs this close (in y) to the ship row are threats
const AIM_TOLERANCE_FIXED = 3000;
const MISSILE_EGG_PANIC = 10;    // tier ≥ 2: this many eggs on screen ⇒ missile

export function createChickenBot(
  seat: Seat,
  difficulty: BotDifficulty,
  config: RoomInitConfig<ChickenInvadersBalance>,
): IBotController<ChickenInvadersStateV2, ChickenInvadersClientInput> {
  const profile: BotDifficultyProfile =
    manifest.config.botSupport?.profiles[difficulty]
    ?? manifest.config.botSupport!.profiles.EASY!;
  const dodgePermille = DODGE_PERMILLE[difficulty] ?? 300;
  const map = config.mapDimensions ?? manifest.config.mapDimensions!;
  const stagger = seat.seatId * 7;

  return {
    seatId: seat.seatId,
    playerId: seat.playerId,
    onTick(state: ChickenInvadersStateV2, tick: number, prng: DeterministicRng): ChickenInvadersClientInput[] {
      if (state.phase !== "PLAYING") return [];
      if ((tick + stagger) % profile.reactionDelayTicks !== 0) return [];
      const me = state.players.find(p => p.playerId === seat.playerId);
      if (!me || me.lives <= 0) return [];

      const bal = config.balance;
      const out: ChickenInvadersClientInput[] = [];

      // 1) Dodge a threatening egg.
      const threat = state.eggs.find(egg =>
        Math.abs(egg.x - me.x) < DODGE_RADIUS_FIXED
        && bal.shipYFixed - egg.y < THREAT_WINDOW_Y
        && egg.y < bal.shipYFixed);
      if (threat && prng.rangeFixed(0, 999) < dodgePermille) {
        // Move away; at a map edge, flip inward.
        let dx: -1 | 1 = threat.x >= me.x ? -1 : 1;
        if (me.x < 5000) dx = 1;
        if (me.x > map.x - 5000) dx = -1;
        out.push({ type: "MOVE", playerId: seat.playerId, dx });
        return out; // dodging preempts hunting this tick
      }

      // 2) Hunt: nearest chicken by |Δx| (or the boss).
      let targetX: number | null = null;
      if (state.boss) {
        targetX = state.boss.x;
      } else if (state.wave.chickens.length > 0) {
        let best = Infinity;
        for (const slot of state.wave.chickens) {
          const pos = chickenPos(slot, state.wave, bal, map);
          const d = Math.abs(pos.x - me.x);
          if (d < best) {
            best = d;
            targetX = pos.x;
          }
        }
      }

      if (targetX !== null) {
        const jittered = targetX + prng.rangeFixed(-profile.aimJitterFixed, profile.aimJitterFixed);
        const dx = jittered - me.x;
        if (Math.abs(dx) > AIM_TOLERANCE_FIXED) {
          out.push({ type: "MOVE", playerId: seat.playerId, dx: dx > 0 ? 1 : -1 });
        }
        // 3) Fire when roughly aligned and cold. Mistakes hesitate instead.
        if (Math.abs(dx) <= AIM_TOLERANCE_FIXED + profile.aimJitterFixed
          && me.fireCooldownUntil <= tick
          && me.respawnUntil <= tick
          && prng.rangeFixed(0, 999) >= profile.mistakeRatePermille) {
          out.push({ type: "FIRE", playerId: seat.playerId });
        }
      }

      // 4) Panic missile (tier ≥ 2).
      if (profile.strategyTier >= 2 && me.missiles > 0 && state.eggs.length >= MISSILE_EGG_PANIC) {
        out.push({ type: "USE_MISSILE", playerId: seat.playerId });
      }

      return out;
    },
  };
}
