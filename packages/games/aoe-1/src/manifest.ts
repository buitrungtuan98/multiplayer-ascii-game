import type { GameManifest } from "@ascii-game/shared-types";
import type { AoeBalance } from "@ascii-game/shared-types/games/aoe-1";

export const manifest: GameManifest<AoeBalance> = {
  config: {
    gameId: "aoe-1",
    gameTitle: "Age of Empires 1 ASCII Edition",
    gameType: "LOCKSTEP_REALTIME",
    tickRateHz: 15,
    maxPlayers: 8,
    minPlayersToStart: 1,
    maxRoomsAllowed: 1000,
    // Matches the legacy 20×20 tree/board area.
    mapDimensions: { x: 20000, y: 20000 },
    balance: {
      villagerCount: 3,
      villagerHp: 25,
      townCenterHp: 600,
      treeCount: 20,
      treeWood: 100,
      startWood: 200,
      startFood: 200,
      moveSpeedFixed: 150,
      // economy (2d)
      gatherIntervalTicks: 15,
      gatherAmount: 5,
      gatherRangeFixed: 800,
      // Economy loop: wood is renewable (chopping), food is a finite starting stock.
      // Villagers cost food (hard cap ~4 trains); the army runs on wood.
      villagerCostFood: 50,
      clubmanCostFood: 0,
      clubmanCostWood: 40,
      villagerBuildTicks: 60,
      clubmanBuildTicks: 90,
      tcSpawnOffsetFixed: 1500,
      // combat (2d)
      clubmanHp: 50,
      clubmanDamage: 5,
      villagerDamage: 2,
      attackRangeFixed: 900,
      attackCooldownTicks: 15,
      // bot thresholds (BOTS.md §2.3 — data, indexed by strategyTier)
      botVillagerTargetByTier: [4, 5, 6, 7], // 3 start + up to 4 trained (200 food)
      botArmyTargetByTier: [2, 3, 5, 8],
      botAttackTickByTier: [1200, 900, 600, 300],
    },
    botSupport: {
      maxBots: 7,
      profiles: {
        EASY: {
          reactionDelayTicks: 30, actionsPerSecondFixed: 1000, mistakeRatePermille: 300,
          aimJitterFixed: 0, strategyTier: 0, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
        MEDIUM: {
          reactionDelayTicks: 20, actionsPerSecondFixed: 2000, mistakeRatePermille: 150,
          aimJitterFixed: 0, strategyTier: 1, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
        HARD: {
          reactionDelayTicks: 10, actionsPerSecondFixed: 4000, mistakeRatePermille: 50,
          aimJitterFixed: 0, strategyTier: 2, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
        INSANE: {
          reactionDelayTicks: 5, actionsPerSecondFixed: 8000, mistakeRatePermille: 0,
          aimJitterFixed: 0, strategyTier: 3, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
      },
    },
    seedPolicy: "RANDOM_PER_ROOM",
    persistence: "EPHEMERAL",
  },
  docs: {
    description:
      "ASCII RTS with the full minimal loop: villagers chop trees for wood, Town Centers "
      + "train villagers and clubmen, armies fight with range/cooldown combat, and losing "
      + "your Town Center eliminates you — last player standing wins.",
    controls: [
      { input: "Click own unit", action: "Select it" },
      { input: "Click a tree (villager selected)", action: "Gather wood" },
      { input: "Click an enemy (unit selected)", action: "Attack it" },
      { input: "Click ground (unit selected)", action: "Move there" },
      { input: "V / C", action: "Train a villager / clubman at your Town Center" },
    ],
    status: "Implemented",
  },
  // Art + colors verbatim from the legacy AoeSpriteCache.
  sprites: {
    ISO_GRASS: { text: "   /\\\n  /  \\\n  \\  /\n   \\/   ", color: "#005500" },
    VILLAGER: { text: " [v_v]\n /| |\\\n  / \\  ", color: "#FFFF33" },
    CLUBMAN: { text: " [>_<]P\n /| |\n / \\   ", color: "#FF3333" },
    TOWN_CENTER: { text: "   /\\\n  /  \\\n /____\\\n |    |\n |____| ", color: "#AAAAAA" },
    TREE: { text: "  /\\\n //\\\\\n  ||  ", color: "#00AA00" },
  },
};
