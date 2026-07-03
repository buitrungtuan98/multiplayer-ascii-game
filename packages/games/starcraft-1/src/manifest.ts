import type { GameManifest } from "@ascii-game/shared-types";
import type { ScBalance } from "@ascii-game/shared-types/games/starcraft-1";

// Balance values are the legacy engine's hardcoded truth: SPEED = fromFloat(0.2) = 200,
// FLY_SPEED = fromFloat(0.4) = 400, and the JOIN spawn constants (50/1500/40/120).
export const manifest: GameManifest<ScBalance> = {
  config: {
    gameId: "starcraft-1",
    gameTitle: "StarCraft ASCII Edition (Demo)",
    gameType: "LOCKSTEP_REALTIME",
    tickRateHz: 15,
    maxPlayers: 8,
    minPlayersToStart: 1,
    maxRoomsAllowed: 1000,
    mapDimensions: { x: 20000, y: 20000 },
    balance: {
      startMinerals: 50,
      baseHp: 1500,
      marineCount: 2,
      marineHp: 40,
      mutaliskHp: 120,
      groundSpeedFixed: 200,
      flySpeedFixed: 400,
    },
    seedPolicy: "RANDOM_PER_ROOM",
    persistence: "EPHEMERAL",
  },
  docs: {
    description:
      "Isometric ASCII RTS movement demo: each player commands a base, marines, and a "
      + "flying mutalisk on a shared space map. Deliberately frozen as a demo (ROADMAP 2e "
      + "decision): AoE carries the full RTS loop; SC gets it ported — or the two merge — "
      + "when there is real demand for a second RTS.",
    controls: [
      { input: "Click quân của mình", action: "Chọn quân đó (khung trắng)" },
      { input: "Click nền", action: "Ra lệnh quân đã chọn di chuyển tới đó" },
    ],
    status: "Partial",
  },
  sprites: {
    ISO_SPACE: { text: "   /\\\n  / .\\\n  \\  /\n   \\/   ", color: "#101040" },
    BASE: { text: "  ____\n /    \\\n |[==]|\n |____| ", color: "#AAAAFF" },
    MARINE: { text: " [M]\n /|\\\n / \\  ", color: "#33FF33" },
    MUTALISK: { text: " ~_O>\n <_/   ", color: "#FF33FF" },
  },
};
