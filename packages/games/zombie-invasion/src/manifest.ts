import type { GameManifest, ZombieBalance } from "@ascii-game/shared-types";

export const manifest: GameManifest<ZombieBalance> = {
  config: {
    gameId: "zombie-invasion",
    gameTitle: "Zombie Invasion CO-OP",
    gameType: "LOCKSTEP_REALTIME",
    tickRateHz: 30,
    maxPlayers: 4,
    minPlayersToStart: 1,
    maxRoomsAllowed: 500,
    // Matches the FlowField's 100×100 grid.
    mapDimensions: { x: 100000, y: 100000 },
    balance: {
      maxZombies: 500,
      heroMoveSpeedFixed: 1500,
      zombieMoveSpeedFixed: 2000,
      spawnIntervalTicks: 30,
      heroHp: 100,
      zombieHp: 20,
      heroSpawnFixed: { x: 50000, y: 50000 },
      // combat (ROADMAP 2b)
      shootRangeFixed: 30000,        // 30 units
      shootDamage: 10,               // 2 shots per wave-1 zombie
      shootCooldownTicks: 10,        // 3 shots/s at 30 Hz
      aimRadiusFixed: 5000,          // aim snap radius
      zombieContactDamage: 5,
      zombieAttackIntervalTicks: 15, // 2 bites/s
      contactRangeFixed: 2500,
      // waves (ROADMAP 2b)
      baseWaveCount: 8,
      waveCountGrowth: 4,
      waveHpGrowth: 10,
      waveGraceTicks: 90,            // 3 s breather
      zombieKillScore: 10,
    },
    botSupport: {
      maxBots: 3,
      // Wingman tiers (docs/BOTS.md §2.2): reaction cadence 15→2 ticks, aim jitter
      // 4000→250, mistakes = shoot the wrong spot or skip. Tier 0 wanders + shoots;
      // tier 1+ adds kite/cohesion positioning.
      profiles: {
        EASY: {
          reactionDelayTicks: 15, actionsPerSecondFixed: 2000, mistakeRatePermille: 300,
          aimJitterFixed: 4000, strategyTier: 0, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
        MEDIUM: {
          reactionDelayTicks: 8, actionsPerSecondFixed: 4000, mistakeRatePermille: 150,
          aimJitterFixed: 2000, strategyTier: 1, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
        HARD: {
          reactionDelayTicks: 4, actionsPerSecondFixed: 6000, mistakeRatePermille: 50,
          aimJitterFixed: 1000, strategyTier: 2, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
        INSANE: {
          reactionDelayTicks: 2, actionsPerSecondFixed: 8000, mistakeRatePermille: 0,
          aimJitterFixed: 250, strategyTier: 3, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
      },
    },
    seedPolicy: "RANDOM_PER_ROOM",
    persistence: "EPHEMERAL",
  },
  docs: {
    description:
      "Co-op wave survival: shoot down an ever-growing zombie horde that chases you via "
      + "flow-field pathfinding. Waves spawn from the map edges and grow bigger and tougher; "
      + "a downed hero spectates; a team wipe ends the run. Score is the goal.",
    controls: [
      { input: "WASD / phím mũi tên", action: "Di chuyển nhân vật" },
      { input: "Click / chạm vào màn chơi", action: "Bắn vào vị trí đó (tự nhắm zombie gần nhất)" },
    ],
    status: "Implemented",
  },
  sprites: {
    HERO: { text: " [o_o]\n /| |\\\n / \\   ", color: "#33FF33" },
    HERO_DEAD: { text: "  ___\n [x_x]\n ~~~~~ ", color: "#557755" },
    ZOMBIE: {
      text: " [x_x]\n  | |\\\n / \\   ",
      color: "#FF3333",
      frames: [" [x_x]\n  | |\\\n / \\   ", " [x_x]\n /| |\n  / \\  "],
    },
    GRASS_TILE: { text: " . ", color: "#005500" },
  },
};
