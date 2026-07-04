// gameId → lazy engine factory for client-side replay re-simulation (ROADMAP 4B++).
// The engine is pure (no server-only deps), so the client can re-run it to watch a
// recorded match back. Only games that declare `supportsReplay` need an entry.

import type { BaseGameEngine } from "@ascii-game/game-engine-sdk";
import type { RoomInitConfig } from "@ascii-game/shared-types";

/* eslint-disable @typescript-eslint/no-explicit-any */
export const ReplayEngineRegistry: Record<
  string,
  () => Promise<(config: RoomInitConfig<any>) => BaseGameEngine<any, any, any>>
> = {
  "chicken-invaders": () =>
    import("@ascii-game/game-chicken-invaders/engine").then(
      m => (c: RoomInitConfig<any>) => new m.ChickenInvadersEngine(c),
    ),
};
