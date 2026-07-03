// gameId → lazy ClientGameModule import; each game's render code is its own chunk
// (docs/FOUNDATION.md §2.3). The new-game scaffolder inserts a line at the anchor.

import type { ClientGameModule } from "@ascii-game/game-client-sdk";

export const ClientRegistry: Record<string, () => Promise<ClientGameModule>> = {
  "zombie-invasion": () => import("@ascii-game/game-zombie-invasion/client").then(m => m.zombieClient),
  "uno": () => import("@ascii-game/game-uno/client").then(m => m.unoClient),
  "aoe-1": () => import("@ascii-game/game-aoe-1/client").then(m => m.aoeClient),
  "starcraft-1": () => import("@ascii-game/game-starcraft-1/client").then(m => m.scClient),
  "chicken-invaders": () => import("@ascii-game/game-chicken-invaders/client").then(m => m.chickenInvadersClient),
  // docgen:registry (new games are inserted here by scripts/new-game.ts)
};
