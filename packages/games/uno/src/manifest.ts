import type { GameManifest } from "@ascii-game/shared-types";
import type { UnoBalance } from "@ascii-game/shared-types/games/uno";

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
      actionCardPoints: 20,
      wildCardPoints: 50,
    },
    botSupport: {
      maxBots: 9,
      // Turn-based tiers (docs/BOTS.md §2.1): strategyTier picks the planner,
      // mistakeRatePermille adds human-looking (always LEGAL) errors, think delay
      // is in 250 ms scheduler ticks. Realtime-only fields are neutral.
      profiles: {
        EASY:   { reactionDelayTicks: 1, actionsPerSecondFixed: 1000, mistakeRatePermille: 300, aimJitterFixed: 0, strategyTier: 0, lookaheadDepth: 0, thinkDelayTicksMin: 3, thinkDelayTicksMax: 8 },
        MEDIUM: { reactionDelayTicks: 1, actionsPerSecondFixed: 1000, mistakeRatePermille: 120, aimJitterFixed: 0, strategyTier: 1, lookaheadDepth: 0, thinkDelayTicksMin: 2, thinkDelayTicksMax: 6 },
        HARD:   { reactionDelayTicks: 1, actionsPerSecondFixed: 1000, mistakeRatePermille: 40,  aimJitterFixed: 0, strategyTier: 2, lookaheadDepth: 0, thinkDelayTicksMin: 2, thinkDelayTicksMax: 5 },
        INSANE: { reactionDelayTicks: 1, actionsPerSecondFixed: 1000, mistakeRatePermille: 0,   aimJitterFixed: 0, strategyTier: 3, lookaheadDepth: 1, thinkDelayTicksMin: 1, thinkDelayTicksMax: 3 },
      },
    },
    seedPolicy: "RANDOM_PER_ROOM",
    persistence: "REDIS_SNAPSHOT",
    turnTimerMs: 45000, // on expiry the runtime injects SYS_TURN_TIMEOUT → auto-draw
  },
  docs: {
    description:
      "Classic UNO: match the discard pile by color or value; SKIP/REVERSE/DRAW_2 and wilds "
      + "play with full effects; wilds declare the next color. First empty hand wins the pot.",
    controls: [
      { input: "Click the draw pile (center-left card back)", action: "Draw a card (advances your turn)" },
      { input: "Click a card in your hand", action: "Play that card (must match color or value)" },
      { input: "Click a color swatch (after clicking a wild)", action: "Declare the wild's color" },
    ],
    status: "Implemented",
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
