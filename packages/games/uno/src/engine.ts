import { PRNG } from "@ascii-game/core-math";
import { BaseGameEngine, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type {
  BaseGameState, PlayerMetadata, RoomInitConfig, Seat,
} from "@ascii-game/shared-types";
import type {
  UnoBalance, UnoCardV2, UnoClientInput, UnoColor, UnoStateV2, UnoValue,
} from "@ascii-game/shared-types/games/uno";
import { UnoInputSchema } from "@ascii-game/shared-types/schemas/uno";
import { createUnoBot } from "./bot";
import { manifest } from "./manifest";
import { getLegalMoves, handPoints, isLegalPlay } from "./rules";

/** The standard 108-card deck, byte-for-byte the legacy generateDeck() (same ids —
 *  the parity tests and any persisted snapshots depend on them). */
function generateDeck(): UnoCardV2[] {
  const deck: UnoCardV2[] = [];
  const colors: UnoColor[] = ['RED', 'BLUE', 'GREEN', 'YELLOW'];
  const values: UnoValue[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'SKIP', 'REVERSE', 'DRAW_2'];

  colors.forEach(color => {
    deck.push({ id: `${color}_0`, color, value: '0' });
    values.forEach(value => {
      deck.push({ id: `${color}_${value}_1`, color, value });
      deck.push({ id: `${color}_${value}_2`, color, value });
    });
  });

  for (let i = 0; i < 4; i++) {
    deck.push({ id: `WILD_${i}`, color: 'WILD', value: 'WILD' });
    deck.push({ id: `WILD_DRAW_4_${i}`, color: 'WILD', value: 'WILD_DRAW_4' });
  }
  return deck;
}

/** Fisher–Yates with the exact legacy rangeFixed(0, i) call sequence — same seed
 *  ⇒ same shuffle as the legacy engine. */
function shuffle(deck: UnoCardV2[], prng: PRNG): UnoCardV2[] {
  for (let i = deck.length - 1; i > 0; i--) {
    const jInt = prng.rangeFixed(0, i);
    [deck[i], deck[jInt]] = [deck[jInt], deck[i]];
  }
  return deck;
}

export class UnoEngine extends BaseGameEngine<UnoStateV2, UnoClientInput, UnoBalance> {
  private get balance(): UnoBalance {
    return this.config.balance;
  }

  protected initState(rng: PRNG): Omit<UnoStateV2, keyof BaseGameState> {
    return {
      hands: {},
      turnOrder: [],
      currentTurnIndex: 0,
      direction: 1,
      drawPile: shuffle(generateDeck(), rng),
      discardPile: [],
      currentColor: 'RED',
      winnerId: null,
      scores: null,
    };
  }

  /** Deal from the TOP of the pile (pop), one player at a time — the legacy
   *  ACT_JOIN order, so the same seed deals the same hands. */
  protected onPlayerJoin(state: UnoStateV2, seat: Seat, _rng: PRNG): void {
    const hand: UnoCardV2[] = [];
    for (let i = 0; i < this.balance.initialCardsPerPlayer; i++) {
      if (state.drawPile.length > 0) hand.push(state.drawPile.pop()!);
    }
    state.hands[seat.playerId] = hand;
    state.turnOrder.push(seat.playerId);
  }

  /** A leaver's cards go back to the BOTTOM of the draw pile (they resurface last). */
  protected onPlayerLeave(state: UnoStateV2, seat: Seat): void {
    const hand = state.hands[seat.playerId];
    if (hand) state.drawPile.unshift(...hand);
    delete state.hands[seat.playerId];
    const idx = state.turnOrder.indexOf(seat.playerId);
    if (idx !== -1) state.turnOrder.splice(idx, 1);
    state.currentTurnIndex = state.turnOrder.length > 0
      ? state.currentTurnIndex % state.turnOrder.length
      : 0;
  }

  /** Flip the opening card on LOBBY→PLAYING. An action/wild opener applies no
   *  effect (house-simple rule): it just sets the color (wild opener ⇒ RED). */
  protected onGameStart(state: UnoStateV2, _rng: PRNG): void {
    if (state.discardPile.length === 0 && state.drawPile.length > 0) {
      const first = state.drawPile.pop()!;
      state.discardPile.push(first);
      state.currentColor = first.color === 'WILD' ? 'RED' : first.color;
    }
  }

  protected reduce(state: UnoStateV2, inputs: UnoClientInput[], _tick: number, rng: PRNG): UnoStateV2 {
    for (const input of inputs) {
      if (input.type === 'ACT_DRAW') {
        this.performDraw(state, input.playerId, rng);
      } else if (input.type === 'ACT_DISCARD') {
        this.performDiscard(state, input, rng);
      }
    }
    return state;
  }

  private performDiscard(
    state: UnoStateV2,
    input: Extract<UnoClientInput, { type: 'ACT_DISCARD' }>,
    rng: PRNG,
  ): void {
    const hand = state.hands[input.playerId];
    if (!hand) return;
    const cardIdx = hand.findIndex(c => c.id === input.cardId);
    if (cardIdx === -1) return;

    const played = hand.splice(cardIdx, 1)[0];
    state.discardPile.push(played);
    // validateGameInput requires declaredColor on wilds; the fallback covers
    // direct-drive harnesses (goldens) that bypass validation.
    state.currentColor = played.color === 'WILD' ? (input.declaredColor ?? 'RED') : played.color;

    // Card effect, then win check — an ending DRAW_2/WILD_DRAW_4 still penalizes
    // (standard rule: those cards count into the winner's score).
    switch (played.value) {
      case 'SKIP':
        this.advanceTurn(state);
        this.advanceTurn(state);
        break;
      case 'REVERSE':
        state.direction = state.direction === 1 ? -1 : 1;
        if (state.turnOrder.length === 2) {
          // Two players: REVERSE acts as SKIP — the player goes again.
          this.advanceTurn(state);
          this.advanceTurn(state);
        } else {
          this.advanceTurn(state);
        }
        break;
      case 'DRAW_2':
        this.advanceTurn(state);
        this.forceDraw(state, state.turnOrder[state.currentTurnIndex], this.balance.drawPenaltyCount, rng);
        this.advanceTurn(state);
        break;
      case 'WILD_DRAW_4':
        this.advanceTurn(state);
        this.forceDraw(state, state.turnOrder[state.currentTurnIndex], this.balance.wildPenaltyCount, rng);
        this.advanceTurn(state);
        break;
      default:
        this.advanceTurn(state);
    }

    if (hand.length === 0) {
      state.winnerId = input.playerId;
      this.tallyScores(state);
    }
  }

  /** Standard scoring: each loser holds their remaining hand's points; the winner
   *  collects the sum (rules.ts handPoints — balance-driven card values). */
  private tallyScores(state: UnoStateV2): void {
    const scores: Record<string, number> = {};
    let total = 0;
    for (const playerId of state.turnOrder) {
      if (playerId === state.winnerId) continue;
      const pts = handPoints(state.hands[playerId] ?? [], this.balance);
      scores[playerId] = pts;
      total += pts;
    }
    if (state.winnerId) scores[state.winnerId] = total;
    state.scores = scores;
  }

  protected validateGameInput(_player: PlayerMetadata, input: UnoClientInput, state: UnoStateV2): boolean {
    // Turn guard: only the current player may act.
    if (input.playerId !== state.turnOrder[state.currentTurnIndex]) return false;
    if (input.type === 'ACT_DISCARD') {
      const hand = state.hands[input.playerId];
      const card = hand?.find(c => c.id === input.cardId);
      if (!card) return false;
      // ONE legality implementation, shared with the bot (rules.ts — closes F-36b).
      const top = state.discardPile[state.discardPile.length - 1];
      if (!isLegalPlay(card, top, state.currentColor)) return false;
      if (card.color === 'WILD' && !input.declaredColor) return false;
    }
    return true;
  }

  /** SYS_TURN_TIMEOUT auto-draws for the current player — same code path as
   *  ACT_DRAW, so the turn always advances and an AFK player cannot stall. */
  protected onTurnTimeout(state: UnoStateV2, rng: PRNG): void {
    const current = state.turnOrder[state.currentTurnIndex];
    if (current) this.performDraw(state, current, rng);
  }

  protected isGameOver(state: UnoStateV2): boolean {
    return state.winnerId !== null;
  }

  /** Empty pile ⇒ reshuffle the discard pile (minus its top card) with the
   *  in-state PRNG — ROADMAP 2a's proper reshuffle, replacing the Phase-0
   *  deterministic reversal. */
  private refillDrawPile(state: UnoStateV2, rng: PRNG): void {
    if (state.drawPile.length > 0 || state.discardPile.length <= 1) return;
    const topCard = state.discardPile.pop()!;
    state.drawPile = shuffle(state.discardPile, rng);
    state.discardPile = [topCard];
  }

  /** Penalty draws (DRAW_2 / WILD_DRAW_4): N cards, no turn movement here —
   *  the caller owns the skip. */
  private forceDraw(state: UnoStateV2, playerId: string | undefined, count: number, rng: PRNG): void {
    if (!playerId) return;
    const hand = state.hands[playerId];
    if (!hand) return;
    for (let i = 0; i < count; i++) {
      this.refillDrawPile(state, rng);
      if (state.drawPile.length === 0) break; // nothing left anywhere
      hand.push(state.drawPile.pop()!);
    }
  }

  /** Voluntary/timeout draw: one card, then the turn advances even when there was
   *  nothing to draw (F-36c anti-deadlock). */
  private performDraw(state: UnoStateV2, playerId: string, rng: PRNG): void {
    this.refillDrawPile(state, rng);
    const hand = state.hands[playerId];
    if (hand) {
      if (state.drawPile.length > 0) {
        hand.push(state.drawPile.pop()!);
      }
      this.advanceTurn(state);
    }
  }

  private advanceTurn(state: UnoStateV2): void {
    if (state.turnOrder.length === 0) return;
    state.currentTurnIndex =
      (state.currentTurnIndex + state.direction + state.turnOrder.length) % state.turnOrder.length;
  }
}

export const unoServer: ServerGameModule<UnoStateV2, UnoClientInput, UnoBalance> = {
  manifest,
  createEngine: (config: RoomInitConfig<UnoBalance>) => new UnoEngine(config),
  inputSchema: UnoInputSchema,
  createBot: createUnoBot,
  currentTurnPlayerId: (state) => state.turnOrder[state.currentTurnIndex] ?? null,
};

export { getLegalMoves, isLegalPlay };
export type { UnoStateV2, UnoClientInput, UnoCardV2 };
