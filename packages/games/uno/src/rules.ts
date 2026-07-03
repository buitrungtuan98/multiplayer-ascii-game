// The ONE legality/scoring implementation, shared by the engine's validateGameInput
// and the bot (docs/BOTS.md §2.1) — a bot that computed legality differently from
// the engine would emit rejected inputs (the F-36b drift class). Pure data helpers:
// no engine, no PRNG, no I/O.

import type { UnoBalance, UnoCardV2, UnoColor } from "@ascii-game/shared-types/games/uno";

/** Standard matching rule: wilds always play; otherwise match the declared color
 *  (not the top card's printed color — a played WILD changes it) or the value. */
export function isLegalPlay(card: UnoCardV2, topCard: UnoCardV2 | undefined, currentColor: UnoColor): boolean {
  if (card.color === 'WILD') return true;
  if (card.color === currentColor) return true;
  return topCard !== undefined && card.value === topCard.value;
}

export function getLegalMoves(hand: UnoCardV2[], topCard: UnoCardV2 | undefined, currentColor: UnoColor): UnoCardV2[] {
  return hand.filter(c => isLegalPlay(c, topCard, currentColor));
}

/** Standard Uno scoring for cards left in a hand at game end. */
export function cardPoints(card: UnoCardV2, balance: UnoBalance): number {
  if (card.color === 'WILD') return balance.wildCardPoints;
  if (card.value === 'SKIP' || card.value === 'REVERSE' || card.value === 'DRAW_2') {
    return balance.actionCardPoints;
  }
  return parseInt(card.value, 10);
}

export function handPoints(hand: UnoCardV2[], balance: UnoBalance): number {
  return hand.reduce((sum, c) => sum + cardPoints(c, balance), 0);
}
