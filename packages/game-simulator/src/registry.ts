// Simulator-local registry (dev-only package). Games are added here as they gain
// bot support; the new-game scaffolder does NOT touch this file.

import type { ServerGameModule } from "@ascii-game/game-engine-sdk";
import { aoeServer } from "@ascii-game/game-aoe-1/engine";
import { chickenInvadersServer } from "@ascii-game/game-chicken-invaders/engine";
import { unoServer } from "@ascii-game/game-uno/engine";
import { zombieServer } from "@ascii-game/game-zombie-invasion/engine";

/* eslint-disable @typescript-eslint/no-explicit-any */
export const SimRegistry: Record<string, ServerGameModule<any, any, any>> = {
  "zombie-invasion": zombieServer,
  "uno": unoServer,
  "chicken-invaders": chickenInvadersServer,
  "aoe-1": aoeServer,
};
