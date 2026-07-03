// Simulator-local registry (dev-only package). Games are added here as they gain
// bot support; the new-game scaffolder does NOT touch this file.

import type { ServerGameModule } from "@ascii-game/game-engine-sdk";
import { zombieServer } from "@ascii-game/game-zombie-invasion/engine";

/* eslint-disable @typescript-eslint/no-explicit-any */
export const SimRegistry: Record<string, ServerGameModule<any, any, any>> = {
  "zombie-invasion": zombieServer,
};
