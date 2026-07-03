// Uno bot tiers (docs/BOTS.md §2.1). One decision pipeline driven entirely by the
// difficulty profile: plan by strategyTier, then a mistake roll may replace the plan
// with a random LEGAL move. All legality comes from rules.ts — the same function the
// engine's validateGameInput uses, so a bot move can never be rejected.
//
// Delta from the BOTS.md sketch: INSANE's "1-ply lookahead" is implemented as a
// follow-up count over the bot's own hand (how many of my remaining cards stay legal
// after this play) instead of cloning the engine — same information, no state copy,
// and it cannot accidentally read hidden opponent hands.

import type {
  BotDifficulty, DeterministicRng, IBotController, RoomInitConfig, Seat,
} from "@ascii-game/shared-types";
import type {
  UnoBalance, UnoCardV2, UnoClientInput, UnoColor, UnoStateV2,
} from "@ascii-game/shared-types/games/uno";
import { manifest } from "./manifest";
import { getLegalMoves, isLegalPlay } from "./rules";

const DECLARABLE: Exclude<UnoColor, 'WILD'>[] = ['RED', 'BLUE', 'GREEN', 'YELLOW'];
const PUNISHERS: string[] = ['SKIP', 'REVERSE', 'DRAW_2', 'WILD_DRAW_4'];

/** What this seat is allowed to know (docs/BOTS.md §1.3.4 fairness): own hand,
 *  public piles, and opponents' hand SIZES — never their contents. Every decision
 *  below is a function of this view only (unit-tested by permutation invariance). */
export interface UnoBotView {
  myHand: UnoCardV2[];
  topCard: UnoCardV2 | undefined;
  currentColor: UnoColor;
  direction: 1 | -1;
  turnOrder: string[];
  currentTurnIndex: number;
  handCounts: Record<string, number>;
  discardPile: UnoCardV2[];
  drawPileCount: number;
}

export function getBotView(state: UnoStateV2, playerId: string): UnoBotView {
  const handCounts: Record<string, number> = {};
  for (const p of state.turnOrder) handCounts[p] = state.hands[p]?.length ?? 0;
  return {
    myHand: state.hands[playerId] ?? [],
    topCard: state.discardPile[state.discardPile.length - 1],
    currentColor: state.currentColor,
    direction: state.direction,
    turnOrder: state.turnOrder,
    currentTurnIndex: state.currentTurnIndex,
    handCounts,
    discardPile: state.discardPile,
    drawPileCount: state.drawPile.length,
  };
}

function colorCounts(cards: UnoCardV2[]): Record<string, number> {
  const counts: Record<string, number> = { RED: 0, BLUE: 0, GREEN: 0, YELLOW: 0 };
  for (const c of cards) if (c.color !== 'WILD') counts[c.color]++;
  return counts;
}

/** Most common color in hand; deterministic tie-break in DECLARABLE order. */
function bestDeclaredColor(hand: UnoCardV2[]): Exclude<UnoColor, 'WILD'> {
  const counts = colorCounts(hand);
  let best: Exclude<UnoColor, 'WILD'> = 'RED';
  for (const color of DECLARABLE) {
    if (counts[color] > counts[best]) best = color;
  }
  return best;
}

function nextPlayerId(view: UnoBotView): string | undefined {
  const n = view.turnOrder.length;
  if (n === 0) return undefined;
  return view.turnOrder[(view.currentTurnIndex + view.direction + n) % n];
}

const isNumberCard = (c: UnoCardV2): boolean => !PUNISHERS.includes(c.value) && c.color !== 'WILD';

/**
 * Card scoring per tier (higher = better):
 *  - tier ≥ 1 (MEDIUM): +same-color count (color control), +2 number cards
 *    (spend numbers, save wilds), −3 wilds while another legal play exists.
 *  - tier ≥ 2 (HARD): +6 punishers when the next seat is at ≤ 2 cards; small
 *    bonus for colors scarce in the discard pile (more of them still in play).
 *  - tier ≥ 3 (INSANE): +2 per own follow-up card that stays legal after this
 *    play (capped) — the 1-ply self-lookahead.
 */
function scoreCard(card: UnoCardV2, legal: UnoCardV2[], view: UnoBotView, tier: number): number {
  let score = 0;
  const counts = colorCounts(view.myHand);

  if (tier >= 1) {
    if (card.color !== 'WILD') score += counts[card.color];
    if (isNumberCard(card)) score += 2;
    if (card.color === 'WILD' && legal.length > 1) score -= 3;
  }

  if (tier >= 2) {
    const next = nextPlayerId(view);
    if (next !== undefined && (view.handCounts[next] ?? 0) <= 2 && PUNISHERS.includes(card.value)) {
      score += 6;
    }
    if (card.color !== 'WILD') {
      const seen = view.discardPile.filter(c => c.color === card.color).length;
      score += Math.max(0, 3 - Math.floor(seen / 3));
    }
  }

  if (tier >= 3) {
    const resultingColor: UnoColor = card.color === 'WILD' ? bestDeclaredColor(view.myHand) : card.color;
    let followUps = 0;
    for (const c of view.myHand) {
      if (c.id !== card.id && isLegalPlay(c, card, resultingColor)) followUps++;
    }
    score += Math.min(followUps, 3) * 2;
  }

  return score;
}

function toDiscard(playerId: string, card: UnoCardV2, view: UnoBotView, prng: DeterministicRng, tier: number): UnoClientInput {
  let declaredColor: Exclude<UnoColor, 'WILD'> | undefined;
  if (card.color === 'WILD') {
    declaredColor = tier === 0
      ? DECLARABLE[prng.rangeFixed(0, 3)]
      : bestDeclaredColor(view.myHand.filter(c => c.id !== card.id));
  }
  return { type: 'ACT_DISCARD', playerId, cardId: card.id, declaredColor };
}

export function createUnoBot(
  seat: Seat,
  difficulty: BotDifficulty,
  _config: RoomInitConfig<UnoBalance>,
): IBotController<UnoStateV2, UnoClientInput> {
  const profile = manifest.config.botSupport!.profiles[difficulty]
    ?? manifest.config.botSupport!.profiles.EASY!;

  return {
    seatId: seat.seatId,
    playerId: seat.playerId,

    onTurn(state: UnoStateV2, _turnNumber: number, prng: DeterministicRng): UnoClientInput | null {
      const view = getBotView(state, seat.playerId);
      if (view.turnOrder[view.currentTurnIndex] !== seat.playerId) return null;

      const legal = getLegalMoves(view.myHand, view.topCard, view.currentColor);
      if (legal.length === 0) {
        return { type: 'ACT_DRAW', playerId: seat.playerId };
      }

      // Mistake roll: a uniformly random LEGAL play — human-looking, never invalid.
      if (prng.rangeFixed(0, 999) < profile.mistakeRatePermille) {
        const pick = legal[prng.rangeFixed(0, legal.length - 1)];
        return toDiscard(seat.playerId, pick, view, prng, 0);
      }

      const tier = profile.strategyTier;
      if (tier === 0) {
        const pick = legal[prng.rangeFixed(0, legal.length - 1)];
        return toDiscard(seat.playerId, pick, view, prng, 0);
      }

      let best = legal[0];
      let bestScore = -Infinity;
      for (const card of legal) {
        const s = scoreCard(card, legal, view, tier);
        if (s > bestScore) {
          bestScore = s;
          best = card;
        }
      }
      return toDiscard(seat.playerId, best, view, prng, tier);
    },
  };
}
