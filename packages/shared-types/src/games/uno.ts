// Uno on the engine SDK (replaces the legacy ./uno types at cutover).
// Card shapes are redefined fresh here (same shapes as the legacy file, which is
// deleted at cutover); seats/phase/rng move into BaseGameState.

import type { BaseGameState } from "../engine";

export type UnoColor = 'RED' | 'BLUE' | 'GREEN' | 'YELLOW' | 'WILD';
export type UnoValue =
  | '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9'
  | 'SKIP' | 'REVERSE' | 'DRAW_2' | 'WILD' | 'WILD_DRAW_4';

export interface UnoCardV2 {
  id: string; // "RED_5_1", "WILD_DRAW_4_0" — same id scheme as the legacy deck
  color: UnoColor;
  value: UnoValue;
}

/** Balance values match the pre-port engine behavior (F-33): 7-card deal; the
 *  penalty counts are declared for ROADMAP 2a (DRAW_2/WILD_DRAW_4 effects) —
 *  the engine does not apply them yet, keeping legacy parity. */
export interface UnoBalance {
  initialCardsPerPlayer: number;  // 7
  drawPenaltyCount: number;       // 2
  wildPenaltyCount: number;       // 4
}

export interface UnoStateV2 extends BaseGameState {
  hands: Record<string, UnoCardV2[]>;
  turnOrder: string[];
  currentTurnIndex: number;
  direction: 1 | -1;
  drawPile: UnoCardV2[];
  discardPile: UnoCardV2[];
  currentColor: UnoColor;   // effective color after a WILD is declared
  winnerId: string | null;
}

export type UnoClientInput =
  | { type: 'ACT_DRAW'; playerId: string }
  | {
      type: 'ACT_DISCARD';
      playerId: string;
      cardId: string;
      declaredColor?: Exclude<UnoColor, 'WILD'>;
    };
