import type {
  BotDifficulty, BotDifficultyProfile, DeterministicRng, IBotController,
  RoomInitConfig, Seat, ZombieBalance, ZombieClientInput, ZombieStateV2,
} from "@ascii-game/shared-types";
import { manifest } from "./manifest";

// The "wanderer" tier (docs/BOTS.md §2.2): movement-only until combat lands with
// ROADMAP 2b, at which point kite/cohesion/shoot layers replace the random walk.
// Deterministic: decisions are a pure function of (tick, prng, profile); the runtime
// seeds one PRNG per bot seat from the room seed.
export function createZombieBot(
  seat: Seat,
  difficulty: BotDifficulty,
  _config: RoomInitConfig<ZombieBalance>,
): IBotController<ZombieStateV2, ZombieClientInput> {
  const profile: BotDifficultyProfile =
    manifest.config.botSupport?.profiles[difficulty]
    ?? manifest.config.botSupport!.profiles.EASY!;
  const stagger = seat.seatId * 7; // spread bots off each other's decision ticks

  return {
    seatId: seat.seatId,
    playerId: seat.playerId,
    onTick(state: ZombieStateV2, tick: number, prng: DeterministicRng): ZombieClientInput[] {
      if (state.phase !== "PLAYING") return [];
      if ((tick + stagger) % profile.reactionDelayTicks !== 0) return [];
      const dirs: (-1 | 0 | 1)[] = [-1, 0, 1];
      const dirX = dirs[prng.rangeFixed(0, 2)];
      const dirY = dirs[prng.rangeFixed(0, 2)];
      if (dirX === 0 && dirY === 0) return [];
      return [{ type: "MOVE", playerId: seat.playerId, dirX, dirY }];
    },
  };
}
