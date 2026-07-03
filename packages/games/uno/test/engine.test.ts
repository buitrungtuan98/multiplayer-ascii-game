import { describe, expect, test } from "bun:test";
import { runGolden } from "@ascii-game/game-engine-sdk";
import type { RoomInitConfig, SysInput } from "@ascii-game/shared-types";
import type { UnoBalance, UnoCardV2, UnoClientInput, UnoStateV2 } from "@ascii-game/shared-types/games/uno";
import { UnoEngine, unoServer } from "../src/engine";
import { manifest } from "../src/manifest";
import { cardPoints, getLegalMoves, handPoints, isLegalPlay } from "../src/rules";

const CONFIG: RoomInitConfig<UnoBalance> = {
  roomId: "t", gameId: "uno",
  maxPlayers: manifest.config.maxPlayers,
  minPlayersToStart: manifest.config.minPlayersToStart,
  seed: 4242,
  balance: manifest.config.balance,
};

const join = (p: string): SysInput => ({ type: "SYS_JOIN", playerId: p, username: p, kind: "HUMAN" });
const start: SysInput = { type: "SYS_START", playerId: "p1" };
const draw = (p: string): UnoClientInput => ({ type: "ACT_DRAW", playerId: p });
const card = (id: string, color: UnoCardV2["color"], value: UnoCardV2["value"]): UnoCardV2 =>
  ({ id, color, value });

function playingState(players: string[] = ["p1", "p2"]): { engine: UnoEngine; state: UnoStateV2 } {
  const engine = new UnoEngine(CONFIG);
  let state = engine.initialize();
  state = engine.update(state, [...players.map(join), start], 0);
  return { engine, state };
}

/** Surgically set up "player X is about to act with exactly this hand". */
function rig(state: UnoStateV2, playerId: string, hand: UnoCardV2[], topCard: UnoCardV2): void {
  state.hands[playerId] = hand;
  state.discardPile = [topCard];
  state.currentColor = topCard.color === "WILD" ? "RED" : topCard.color;
  state.currentTurnIndex = state.turnOrder.indexOf(playerId);
  state.direction = 1;
}

describe("rules (shared by engine validation and the bot — F-36b)", () => {
  const top = card("RED_5_1", "RED", "5");

  test("legality: wild always; color match; value match; otherwise no", () => {
    expect(isLegalPlay(card("WILD_0", "WILD", "WILD"), top, "RED")).toBe(true);
    expect(isLegalPlay(card("RED_9_1", "RED", "9"), top, "RED")).toBe(true);
    expect(isLegalPlay(card("BLUE_5_1", "BLUE", "5"), top, "RED")).toBe(true);
    expect(isLegalPlay(card("BLUE_9_1", "BLUE", "9"), top, "RED")).toBe(false);
    // currentColor (declared by a wild) governs, not the top card's printed color
    expect(isLegalPlay(card("GREEN_2_1", "GREEN", "2"), card("WILD_0", "WILD", "WILD"), "GREEN")).toBe(true);
    expect(isLegalPlay(card("BLUE_2_1", "BLUE", "2"), card("WILD_0", "WILD", "WILD"), "GREEN")).toBe(false);
  });

  test("getLegalMoves filters a hand", () => {
    const hand = [card("BLUE_9_1", "BLUE", "9"), card("RED_1_1", "RED", "1"), card("WILD_0", "WILD", "WILD")];
    expect(getLegalMoves(hand, top, "RED").map(c => c.id)).toEqual(["RED_1_1", "WILD_0"]);
  });

  test("scoring: numbers face value, actions 20, wilds 50 (balance-driven)", () => {
    const b = manifest.config.balance;
    expect(cardPoints(card("RED_7_1", "RED", "7"), b)).toBe(7);
    expect(cardPoints(card("RED_SKIP_1", "RED", "SKIP"), b)).toBe(20);
    expect(cardPoints(card("WILD_DRAW_4_0", "WILD", "WILD_DRAW_4"), b)).toBe(50);
    expect(handPoints([card("RED_7_1", "RED", "7"), card("WILD_0", "WILD", "WILD")], b)).toBe(57);
  });
});

describe("UnoEngine (SDK port)", () => {
  test("initialize builds a full deterministic 108-card shuffled deck", () => {
    const engine = new UnoEngine(CONFIG);
    const state = engine.initialize();
    expect(state.drawPile.length).toBe(108);
    expect(state.phase).toBe("LOBBY");
    // Same seed -> same shuffle order
    const again = new UnoEngine(CONFIG).initialize();
    expect(again.drawPile.map(c => c.id)).toEqual(state.drawPile.map(c => c.id));
  });

  test("two SYS_JOINs deal 7+7 and SYS_START flips the opening card", () => {
    const { state } = playingState();
    expect(state.phase).toBe("PLAYING");
    expect(state.turnOrder).toEqual(["p1", "p2"]);
    expect(state.hands["p1"].length).toBe(7);
    expect(state.hands["p2"].length).toBe(7);
    expect(state.discardPile.length).toBe(1);
    expect(state.drawPile.length).toBe(108 - 14 - 1);
    const top = state.discardPile[0];
    expect(state.currentColor).toBe(top.color === "WILD" ? "RED" : top.color);
  });

  test("ACT_DRAW adds a card and advances the turn", () => {
    const { engine, state } = playingState();
    const current = state.turnOrder[state.currentTurnIndex];
    const before = state.currentTurnIndex;
    const next = engine.update(state, [draw(current)], 1);
    expect(next.hands[current].length).toBe(8);
    expect(next.currentTurnIndex).not.toBe(before);
  });

  test("empty draw pile is PRNG-reshuffled from the discard pile, keeping its top card", () => {
    const { engine, state } = playingState();
    const current = state.turnOrder[state.currentTurnIndex];
    state.drawPile = [];
    state.discardPile = state.hands[current].splice(0, 3).concat(state.discardPile);
    const topBefore = state.discardPile[state.discardPile.length - 1];
    const discardCount = state.discardPile.length;

    const next = engine.update(state, [draw(current)], 1);
    expect(next.discardPile.length).toBe(1);
    expect(next.discardPile[0].id).toBe(topBefore.id);
    // one card drawn from the (discardCount - 1) recycled cards
    expect(next.drawPile.length).toBe(discardCount - 1 - 1);
    expect(next.hands[current].length).toBe(5); // 7 - 3 spliced + 1 drawn

    // Reshuffle is deterministic: same seed + same setup reproduces the pile order.
    const second = (() => {
      const { engine: e2, state: s2 } = playingState();
      const c2 = s2.turnOrder[s2.currentTurnIndex];
      s2.drawPile = [];
      s2.discardPile = s2.hands[c2].splice(0, 3).concat(s2.discardPile);
      return e2.update(s2, [draw(c2)], 1);
    })();
    expect(second.drawPile.map(c => c.id)).toEqual(next.drawPile.map(c => c.id));
  });

  test("draw with nothing to recycle still advances the turn (no soft-lock)", () => {
    const { engine, state } = playingState();
    const current = state.turnOrder[state.currentTurnIndex];
    state.drawPile = [];
    state.discardPile = state.discardPile.slice(-1); // only the top card
    const before = state.currentTurnIndex;
    const next = engine.update(state, [draw(current)], 1);
    expect(next.currentTurnIndex).not.toBe(before);
    expect(next.hands[current].length).toBe(7); // nothing to draw
  });

  test("SKIP skips the next player (3p)", () => {
    const { engine, state } = playingState(["p1", "p2", "p3"]);
    rig(state, "p1", [card("RED_SKIP_1", "RED", "SKIP"), card("BLUE_1_1", "BLUE", "1")], card("RED_5_1", "RED", "5"));
    const next = engine.update(state, [
      { type: "ACT_DISCARD", playerId: "p1", cardId: "RED_SKIP_1" },
    ], 1);
    expect(next.turnOrder[next.currentTurnIndex]).toBe("p3"); // p2 skipped
  });

  test("REVERSE flips direction (3p) and acts as SKIP with 2 players", () => {
    const three = playingState(["p1", "p2", "p3"]);
    rig(three.state, "p1", [card("RED_REVERSE_1", "RED", "REVERSE"), card("BLUE_1_1", "BLUE", "1")], card("RED_5_1", "RED", "5"));
    const n3 = three.engine.update(three.state, [
      { type: "ACT_DISCARD", playerId: "p1", cardId: "RED_REVERSE_1" },
    ], 1);
    expect(n3.direction).toBe(-1);
    expect(n3.turnOrder[n3.currentTurnIndex]).toBe("p3"); // reversed neighbor

    const two = playingState();
    rig(two.state, "p1", [card("RED_REVERSE_1", "RED", "REVERSE"), card("BLUE_1_1", "BLUE", "1")], card("RED_5_1", "RED", "5"));
    const n2 = two.engine.update(two.state, [
      { type: "ACT_DISCARD", playerId: "p1", cardId: "RED_REVERSE_1" },
    ], 1);
    expect(n2.turnOrder[n2.currentTurnIndex]).toBe("p1"); // plays again
  });

  test("DRAW_2: the victim draws 2 and is skipped", () => {
    const { engine, state } = playingState(["p1", "p2", "p3"]);
    rig(state, "p1", [card("RED_DRAW_2_1", "RED", "DRAW_2"), card("BLUE_1_1", "BLUE", "1")], card("RED_5_1", "RED", "5"));
    const p2Before = state.hands["p2"].length;
    const next = engine.update(state, [
      { type: "ACT_DISCARD", playerId: "p1", cardId: "RED_DRAW_2_1" },
    ], 1);
    expect(next.hands["p2"].length).toBe(p2Before + manifest.config.balance.drawPenaltyCount);
    expect(next.turnOrder[next.currentTurnIndex]).toBe("p3");
  });

  test("WILD_DRAW_4: victim draws 4, is skipped, and the declared color takes effect", () => {
    const { engine, state } = playingState(["p1", "p2", "p3"]);
    rig(state, "p1", [card("WILD_DRAW_4_0", "WILD", "WILD_DRAW_4"), card("BLUE_1_1", "BLUE", "1")], card("RED_5_1", "RED", "5"));
    const p2Before = state.hands["p2"].length;
    const next = engine.update(state, [
      { type: "ACT_DISCARD", playerId: "p1", cardId: "WILD_DRAW_4_0", declaredColor: "GREEN" },
    ], 1);
    expect(next.hands["p2"].length).toBe(p2Before + manifest.config.balance.wildPenaltyCount);
    expect(next.turnOrder[next.currentTurnIndex]).toBe("p3");
    expect(next.currentColor).toBe("GREEN");
  });

  test("discarding the last card wins and tallies scores (losers' points -> winner)", () => {
    const { engine, state } = playingState(["p1", "p2", "p3"]);
    rig(state, "p1", [card("RED_9_1", "RED", "9")], card("RED_5_1", "RED", "5"));
    state.hands["p2"] = [card("BLUE_7_1", "BLUE", "7"), card("WILD_0", "WILD", "WILD")]; // 57
    state.hands["p3"] = [card("GREEN_SKIP_1", "GREEN", "SKIP")];                          // 20
    const next = engine.update(state, [
      { type: "ACT_DISCARD", playerId: "p1", cardId: "RED_9_1" },
    ], 1);
    expect(next.phase).toBe("FINISHED");
    expect(next.winnerId).toBe("p1");
    expect(next.scores).toEqual({ p2: 57, p3: 20, p1: 77 });
  });

  test("validateInput: out-of-turn, unknown card, ILLEGAL card, and undeclared wild are rejected", () => {
    const { engine, state } = playingState();
    const current = state.turnOrder[state.currentTurnIndex];
    const other = state.turnOrder.find(p => p !== current)!;
    rig(state, current, [
      card("BLUE_9_1", "BLUE", "9"),   // illegal vs RED_5
      card("RED_1_1", "RED", "1"),     // legal (color)
      card("WILD_0", "WILD", "WILD"),  // legal, needs declaredColor
    ], card("RED_5_1", "RED", "5"));

    const me = { playerId: current, username: current };
    expect(engine.validateInput({ playerId: other, username: other }, draw(other), state)).toBe(false);
    expect(engine.validateInput(me, draw(current), state)).toBe(true);
    expect(engine.validateInput(me,
      { type: "ACT_DISCARD", playerId: current, cardId: "NOT_A_CARD" }, state)).toBe(false);
    expect(engine.validateInput(me,
      { type: "ACT_DISCARD", playerId: current, cardId: "BLUE_9_1" }, state)).toBe(false);
    expect(engine.validateInput(me,
      { type: "ACT_DISCARD", playerId: current, cardId: "RED_1_1" }, state)).toBe(true);
    expect(engine.validateInput(me,
      { type: "ACT_DISCARD", playerId: current, cardId: "WILD_0" }, state)).toBe(false);
    expect(engine.validateInput(me,
      { type: "ACT_DISCARD", playerId: current, cardId: "WILD_0", declaredColor: "BLUE" }, state)).toBe(true);
  });

  test("SYS_TURN_TIMEOUT auto-draws for the current player and advances the turn", () => {
    const { engine, state } = playingState();
    const current = state.turnOrder[state.currentTurnIndex];
    const before = state.currentTurnIndex;
    const next = engine.update(state, [{ type: "SYS_TURN_TIMEOUT", deadlineTick: 1 } as SysInput], 1);
    expect(next.hands[current].length).toBe(8);
    expect(next.currentTurnIndex).not.toBe(before);
  });

  test("leaver's cards return to the BOTTOM of the draw pile", () => {
    const { engine, state } = playingState();
    const pileBefore = state.drawPile.length;
    const p1Hand = state.hands["p1"].map(c => c.id);
    const next = engine.update(state, [{ type: "SYS_LEAVE", playerId: "p1" } as SysInput], 1);
    expect(next.hands["p1"]).toBeUndefined();
    expect(next.turnOrder).toEqual(["p2"]);
    expect(next.seats.length).toBe(1);
    expect(next.drawPile.length).toBe(pileBefore + 7);
    // Bottom of the pile = index 0 (pop draws from the end)
    expect(next.drawPile.slice(0, 7).map(c => c.id)).toEqual(p1Hand);
    // currentTurnIndex clamped into the shrunken turn order
    expect(next.currentTurnIndex).toBe(0);
  });
});

// Phase-2 (ROADMAP 2a) intentionally changed behavior vs the Phase-1 port: card
// effects apply, legality is enforced, reshuffles consume the PRNG, and the state
// gained `scores` — so the golden hash was re-pinned in the same change (STANDARDS §7).

describe("golden master", () => {
  // inputsAt must be pure of tick, so the alternation is pinned once here: with
  // 2 players a draw always advances the turn by exactly 1, so the current
  // player strictly alternates starting from whoever holds the turn after
  // SYS_START (determined by running the engine once in setup).
  const firstToAct = (() => {
    const { state } = playingState();
    return state.turnOrder[state.currentTurnIndex];
  })();
  const secondToAct = firstToAct === "p1" ? "p2" : "p1";

  const script = {
    totalTicks: 40,
    inputsAt(tick: number): (UnoClientInput | SysInput)[] {
      if (tick === 0) return [join("p1"), join("p2"), start];
      return [draw(tick % 2 === 1 ? firstToAct : secondToAct)];
    },
  };

  const PINNED_HASH = 4116355918; // re-pinned for the 2a behavior change (was 1448713554)

  test("pinned hash, double-run, snapshot round-trip", () => {
    const r = runGolden((c) => new UnoEngine(c), CONFIG, script);
    console.log("UNO_V2_GOLDEN_HASH", r.hash);
    expect(r.doubleRunOk).toBe(true);
    expect(r.roundTripOk).toBe(true);
    expect(r.hash).toBe(PINNED_HASH);
  });

  test("module wiring: schema validates and strips garbage", () => {
    expect(unoServer.inputSchema.safeParse({ type: "ACT_DRAW" }).success).toBe(true);
    expect(unoServer.inputSchema.safeParse({ type: "ACT_DISCARD", cardId: "RED_5_1" }).success).toBe(true);
    expect(unoServer.inputSchema.safeParse(
      { type: "ACT_DISCARD", cardId: "WILD_0", declaredColor: "RED" }).success).toBe(true);
    expect(unoServer.inputSchema.safeParse(
      { type: "ACT_DISCARD", cardId: "WILD_0", declaredColor: "WILD" }).success).toBe(false);
    expect(unoServer.inputSchema.safeParse({ type: "ACT_DISCARD" }).success).toBe(false); // no cardId
    expect(unoServer.inputSchema.safeParse({ type: "ACT_CHEAT", cardId: "RED_5_1" }).success).toBe(false);
    expect(unoServer.currentTurnPlayerId).toBeDefined();
    expect(unoServer.createBot).toBeDefined();
  });
});
