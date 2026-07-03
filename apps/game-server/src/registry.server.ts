// gameId → ServerGameModule. Static imports: every engine ships in the one image;
// startup selects by GAME_ID (docs/FOUNDATION.md §2.3). The new-game scaffolder
// inserts a line at the anchor below.

import type { ServerGameModule } from "@ascii-game/game-engine-sdk";
import { chickenInvadersServer } from "@ascii-game/game-chicken-invaders/engine";
import { zombieServer } from "@ascii-game/game-zombie-invasion/engine";
import { unoServer } from "@ascii-game/game-uno/engine";
import { aoeServer } from "@ascii-game/game-aoe-1/engine";
import { scServer } from "@ascii-game/game-starcraft-1/engine";

/* eslint-disable @typescript-eslint/no-explicit-any */
export const ServerRegistry: Record<string, ServerGameModule<any, any, any>> = {
  "zombie-invasion": zombieServer,
  "uno": unoServer,
  "aoe-1": aoeServer,
  "starcraft-1": scServer,
  "chicken-invaders": chickenInvadersServer,
  // docgen:registry (new games are inserted here by scripts/new-game.ts)
};
