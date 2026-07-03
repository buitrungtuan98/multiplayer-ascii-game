import type { GameManifest } from "@ascii-game/shared-types";
import type { AoeBalance } from "@ascii-game/shared-types/games/aoe-1";

// Balance values are the engine's real pre-port behavior — the registry finally
// tells the truth (F-33). Every number below is a literal from game-logic-aoe.
export const manifest: GameManifest<AoeBalance> = {
  config: {
    gameId: "aoe-1",
    gameTitle: "Age of Empires 1 ASCII Edition",
    gameType: "LOCKSTEP_REALTIME",
    tickRateHz: 15,
    maxPlayers: 8,
    minPlayersToStart: 1,
    maxRoomsAllowed: 1000,
    // Matches the legacy 20×20 tree/board area (the old registry's 120000×120000
    // was decorative — nothing read it).
    mapDimensions: { x: 20000, y: 20000 },
    balance: {
      villagerCount: 3,
      villagerHp: 25,
      townCenterHp: 600,
      treeCount: 20,
      treeHp: 50,
      treeWood: 100,
      startWood: 200,
      startFood: 200,
      moveSpeedFixed: 150,
    },
    seedPolicy: "RANDOM_PER_ROOM",
    persistence: "EPHEMERAL",
  },
  docs: {
    description: "ASCII RTS: each player gets a Town Center and villagers on an isometric map dotted with trees. Select and move units; gathering and combat are roadmap (2d).",
    controls: [
      { input: "Click own unit", action: "Select it" },
      { input: "Click ground", action: "Move the selected unit there" },
    ],
    status: "Partial",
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
