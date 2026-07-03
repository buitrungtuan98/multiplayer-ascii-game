import type { GameManifest } from "@ascii-game/shared-types";
import type { UnoBalance } from "@ascii-game/shared-types/games/uno";

// Balance matches the pre-port engine behavior (F-33): 7-card deal. The penalty
// counts are declared for ROADMAP 2a (DRAW_2 / WILD_DRAW_4 effects) but not yet
// applied by the engine — legacy parity.
export const manifest: GameManifest<UnoBalance> = {
  config: {
    gameId: "uno",
    gameTitle: "Terminal UNO",
    gameType: "TURN_BASED",
    tickRateHz: 0, // event-driven: the room advances on inputs / turn timer
    maxPlayers: 10,
    minPlayersToStart: 2,
    maxRoomsAllowed: 1000,
    balance: {
      initialCardsPerPlayer: 7,
      drawPenaltyCount: 2,
      wildPenaltyCount: 4,
    },
    seedPolicy: "RANDOM_PER_ROOM",
    persistence: "REDIS_SNAPSHOT",
    turnTimerMs: 45000, // on expiry the runtime injects SYS_TURN_TIMEOUT → auto-draw
  },
  docs: {
    description:
      "Classic UNO: shed your hand by matching the discard pile; wilds declare the next color. First empty hand wins.",
    controls: [
      { input: "Click the draw pile (center-left card back)", action: "Draw a card (advances your turn)" },
      { input: "Click a card in your hand", action: "Play that card (wilds declare RED for now)" },
    ],
    status: "Partial",
  },
  // Face cards are NOT listed here: they are generated dynamically client-side
  // (client.ts preRenderCard) from each card's color/value, exactly like the
  // legacy UnoSpriteCache. Only the shared back sprite is static manifest data.
  sprites: {
    CARD_BACK: {
      text: "┌───────┐\n│U N O !│\n│ /\\ /\\ │\n│U N O !│\n└───────┘",
      color: "#FF3333",
      font: '14px "JetBrains Mono", monospace',
    },
  },
};
