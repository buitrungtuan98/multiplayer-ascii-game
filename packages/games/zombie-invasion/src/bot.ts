import type {
  BotDifficulty, BotDifficultyProfile, DeterministicRng, IBotController,
  RoomInitConfig, Seat, ZombieBalance, ZombieClientInput, ZombieStateV2,
} from "@ascii-game/shared-types";
import { manifest } from "./manifest";

// Co-op hero wingman (docs/BOTS.md §2.2). Decision pipeline per cadence tick:
//   1. KITE — nearest zombie inside the kite radius ⇒ move directly away from it.
//   2. SHOOT — cooldown ready and a zombie in range ⇒ fire at it (+aim jitter);
//      a "mistake" roll shoots at the 2nd-nearest instead (or skips the shot).
//   3. COHESION — drift toward the nearest living HUMAN hero (tier ≥ 1).
//   4. Tier 0 falls back to the wander walk.
// Pure function of (state, tick, seat prng, profile) — the simulator gates hold.

const KITE_RADIUS_FIXED = 8000;
const COHESION_RADIUS_FIXED = 20000;

type ZEntity = ZombieStateV2["entities"][number];

function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function quantize(delta: number): -1 | 0 | 1 {
  // ±500 dead-zone (half a hero step) keeps bots from jittering on the spot.
  if (delta > 500) return 1;
  if (delta < -500) return -1;
  return 0;
}

function nearestZombies(state: ZombieStateV2, me: ZEntity): ZEntity[] {
  return state.entities
    .filter(e => e.kind === "ZOMBIE")
    .sort((a, b) => dist2(a.x, a.y, me.x, me.y) - dist2(b.x, b.y, me.x, me.y));
}

export function createZombieBot(
  seat: Seat,
  difficulty: BotDifficulty,
  _config: RoomInitConfig<ZombieBalance>,
): IBotController<ZombieStateV2, ZombieClientInput> {
  const profile: BotDifficultyProfile =
    manifest.config.botSupport?.profiles[difficulty]
    ?? manifest.config.botSupport!.profiles.EASY!;
  const balance = manifest.config.balance;
  const stagger = seat.seatId * 7; // spread bots off each other's decision ticks

  return {
    seatId: seat.seatId,
    playerId: seat.playerId,
    onTick(state: ZombieStateV2, tick: number, prng: DeterministicRng): ZombieClientInput[] {
      if (state.phase !== "PLAYING") return [];
      if ((tick + stagger) % profile.reactionDelayTicks !== 0) return [];
      const me = state.entities.find(e => e.kind === "HERO" && e.id === seat.playerId);
      if (!me || me.state === "DEAD") return [];

      const out: ZombieClientInput[] = [];
      const zombies = nearestZombies(state, me);
      const nearest = zombies[0];

      // 1) Kite away from a too-close zombie (any tier — self-preservation).
      let moved = false;
      if (nearest && dist2(nearest.x, nearest.y, me.x, me.y) <= KITE_RADIUS_FIXED * KITE_RADIUS_FIXED) {
        out.push({
          type: "MOVE", playerId: seat.playerId,
          dirX: quantize(me.x - nearest.x), dirY: quantize(me.y - nearest.y),
        });
        moved = true;
      }

      // 2) Shoot when the cooldown allows and a target is in range.
      const ready = (state.cooldownUntil[seat.playerId] ?? 0) <= tick;
      const range2 = balance.shootRangeFixed * balance.shootRangeFixed;
      if (ready && zombies.length > 0 && dist2(zombies[0].x, zombies[0].y, me.x, me.y) <= range2) {
        const mistake = prng.rangeFixed(0, 999) < profile.mistakeRatePermille;
        // Mistakes look human: aim at the 2nd-nearest, or hesitate (skip).
        const target = mistake ? zombies[1] ?? null : zombies[0];
        if (target) {
          out.push({
            type: "SHOOT", playerId: seat.playerId,
            targetX: target.x + prng.rangeFixed(-profile.aimJitterFixed, profile.aimJitterFixed),
            targetY: target.y + prng.rangeFixed(-profile.aimJitterFixed, profile.aimJitterFixed),
          });
        }
      }

      // 3) Positioning when not kiting: cohesion (tier ≥ 1) or wander (tier 0).
      if (!moved) {
        if (profile.strategyTier >= 1) {
          const buddy = state.entities.find(e =>
            e.kind === "HERO" && e.state !== "DEAD" && e.id !== seat.playerId
            && state.seats.find(s => s.playerId === e.id)?.kind === "HUMAN");
          if (buddy && dist2(buddy.x, buddy.y, me.x, me.y) > COHESION_RADIUS_FIXED * COHESION_RADIUS_FIXED) {
            const dirX = quantize(buddy.x - me.x);
            const dirY = quantize(buddy.y - me.y);
            if (dirX !== 0 || dirY !== 0) {
              out.push({ type: "MOVE", playerId: seat.playerId, dirX, dirY });
              moved = true;
            }
          }
        }
        if (!moved && profile.strategyTier === 0) {
          const dirs: (-1 | 0 | 1)[] = [-1, 0, 1];
          const dirX = dirs[prng.rangeFixed(0, 2)];
          const dirY = dirs[prng.rangeFixed(0, 2)];
          if (dirX !== 0 || dirY !== 0) {
            out.push({ type: "MOVE", playerId: seat.playerId, dirX, dirY });
          }
        }
      }

      return out;
    },
  };
}
