import type { GameManifest, ZombieBalance } from "@ascii-game/shared-types";

// Balance values are the engine's real pre-port behavior — the registry finally
// tells the truth (F-33). The old aspirational maxZombiesCount: 5000 never reached
// the engine; 500 is what shipped and what the goldens pin.
export const manifest: GameManifest<ZombieBalance> = {
  config: {
    gameId: "zombie-invasion",
    gameTitle: "Zombie Invasion CO-OP",
    gameType: "LOCKSTEP_REALTIME",
    tickRateHz: 30,
    maxPlayers: 4,
    minPlayersToStart: 1,
    maxRoomsAllowed: 500,
    // Matches the FlowField's 100×100 grid (the old registry's 50000×50000 was
    // decorative — nothing read it).
    mapDimensions: { x: 100000, y: 100000 },
    balance: {
      maxZombies: 500,
      heroMoveSpeedFixed: 1500,
      zombieMoveSpeedFixed: 2000,
      spawnIntervalTicks: 30,
      heroHp: 100,
      zombieHp: 20,
      heroSpawnFixed: { x: 50000, y: 50000 },
    },
    botSupport: {
      maxBots: 3,
      profiles: {
        EASY: {
          reactionDelayTicks: 15, actionsPerSecondFixed: 2000, mistakeRatePermille: 300,
          aimJitterFixed: 4000, strategyTier: 0, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
      },
    },
    seedPolicy: "RANDOM_PER_ROOM",
    persistence: "EPHEMERAL",
  },
  docs: {
    description: "Co-op survival: heroes dodge an endless zombie horde that chases them via flow-field pathfinding.",
    controls: [
      { input: "WASD / Arrow keys", action: "Move your hero" },
    ],
    status: "Partial",
  },
  sprites: {
    HERO: { text: " [o_o]\n /| |\\\n / \\   ", color: "#33FF33" },
    ZOMBIE: {
      text: " [x_x]\n  | |\\\n / \\   ",
      color: "#FF3333",
      frames: [" [x_x]\n  | |\\\n / \\   ", " [x_x]\n /| |\n  / \\  "],
    },
    GRASS_TILE: { text: " . ", color: "#005500" },
  },
};
