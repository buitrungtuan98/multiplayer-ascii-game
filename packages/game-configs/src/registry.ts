// The aggregated manifest registry (docs/FOUNDATION.md §2.3): game-configs remains
// the canonical SSOT (STANDARDS §10.3) by re-exporting every game's manifest.
// docgen reads this; the lobby validates against it; scripts/new-game.ts inserts
// new games at the anchor.

import type { GameManifest } from "@ascii-game/shared-types";
import { manifest as chickenInvadersServerManifest } from "@ascii-game/game-chicken-invaders/manifest";
import { manifest as zombieInvasion } from "@ascii-game/game-zombie-invasion/manifest";
import { manifest as uno } from "@ascii-game/game-uno/manifest";
import { manifest as aoe1 } from "@ascii-game/game-aoe-1/manifest";
import { manifest as starcraft1 } from "@ascii-game/game-starcraft-1/manifest";

/* eslint-disable @typescript-eslint/no-explicit-any */
export const ManifestRegistry: Record<string, GameManifest<any>> = {
  "zombie-invasion": zombieInvasion,
  "uno": uno,
  "aoe-1": aoe1,
  "starcraft-1": starcraft1,
  "chicken-invaders": chickenInvadersServerManifest,
  // docgen:registry (new games are inserted here by scripts/new-game.ts)
};
