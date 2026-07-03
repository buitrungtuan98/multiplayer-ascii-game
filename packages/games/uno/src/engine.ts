import { PRNG } from "@ascii-game/core-math";
import { BaseGameEngine, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type {
  BaseGameState, PlayerMetadata, RoomInitConfig, Seat,
} from "@ascii-game/shared-types";
import type {
  UnoBalance, UnoCardV2, UnoClientInput, UnoColor, UnoStateV2, UnoValue,
} from "@ascii-game/shared-types/games/uno";
import { UnoInputSchema } from "@ascii-game/shared-types/schemas/uno";
import { manifest } from "./manifest";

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

  /** Flip the opening card (the legacy engine did this on the 2nd join; the SDK
   *  lifecycle moves it to the LOBBY→PLAYING transition — same pop sequence). */
  protected onGameStart(state: UnoStateV2, _rng: PRNG): void {
    if (state.discardPile.length === 0 && state.drawPile.length > 0) {
      const first = state.drawPile.pop()!;
      state.discardPile.push(first);
      state.currentColor = first.color === 'WILD' ? 'RED' : first.color;
    }
  }

  protected reduce(state: UnoStateV2, inputs: UnoClientInput[], _tick: number, _rng: PRNG): UnoStateV2 {
    for (const input of inputs) {
      if (input.type === 'ACT_DRAW') {
        this.performDraw(state, input.playerId);
      } else if (input.type === 'ACT_DISCARD') {
        const hand = state.hands[input.playerId];
        if (!hand) continue;
        const cardIdx = hand.findIndex(c => c.id === input.cardId);
        if (cardIdx !== -1) {
          const played = hand.splice(cardIdx, 1)[0];
          state.discardPile.push(played);
          state.currentColor = input.declaredColor || played.color;
          this.advanceTurn(state);
          if (hand.length === 0) {
            state.winnerId = input.playerId;
          }
        }
      }
    }
    return state;
  }

  protected validateGameInput(_player: PlayerMetadata, input: UnoClientInput, state: UnoStateV2): boolean {
    // Turn guard: only the current player may act.
    if (input.playerId !== state.turnOrder[state.currentTurnIndex]) return false;
    if (input.type === 'ACT_DISCARD') {
      const hand = state.hands[input.playerId];
      if (!hand || !hand.find(c => c.id === input.cardId)) return false;
    }
    // Color/value match legality stays intentionally UNIMPLEMENTED (ROADMAP 2a) —
    // parity with the legacy engine: any card in hand may be discarded.
    return true;
  }

  /** NEW behavior vs legacy (which had no turn timer): SYS_TURN_TIMEOUT auto-draws
   *  for the current player — same code path as ACT_DRAW, so the turn always
   *  advances and an AFK player cannot stall the room. */
  protected onTurnTimeout(state: UnoStateV2, _rng: PRNG): void {
    const current = state.turnOrder[state.currentTurnIndex];
    if (current) this.performDraw(state, current);
  }

  protected isGameOver(state: UnoStateV2): boolean {
    return state.winnerId !== null;
  }

  /** Legacy ACT_DRAW branch, verbatim semantics (Phase-0):
   *  - Empty pile ⇒ refill from the discard pile keeping only its top card, in
   *    REVERSED order — deterministic without consuming the PRNG (a proper
   *    reshuffle lands with ROADMAP 2a).
   *  - The turn advances even when there is nothing to draw (F-36c anti-deadlock). */
  private performDraw(state: UnoStateV2, playerId: string): void {
    if (state.drawPile.length === 0 && state.discardPile.length > 1) {
      const topCard = state.discardPile.pop()!;
      state.drawPile = state.discardPile.reverse();
      state.discardPile = [topCard];
    }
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
};

export type { UnoStateV2, UnoClientInput, UnoCardV2 };
