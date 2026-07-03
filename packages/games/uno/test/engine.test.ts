import { describe, expect, test } from "bun:test";
import { runGolden } from "@ascii-game/game-engine-sdk";
import type { RoomInitConfig, SysInput } from "@ascii-game/shared-types";
import type { UnoBalance, UnoClientInput, UnoStateV2 } from "@ascii-game/shared-types/games/uno";
import { UnoEngine, unoServer } from "../src/engine";
import { manifest } from "../src/manifest";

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

function playingState(): { engine: UnoEngine; state: UnoStateV2 } {
  const engine = new UnoEngine(CONFIG);
  let state = engine.initialize();
  state = engine.update(state, [join("p1"), join("p2"), start], 0);
  return { engine, state };
}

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

  test("empty draw pile is refilled from the discard pile, keeping its top card (F-36c)", () => {
    const { engine, state } = playingState();
    const current = state.turnOrder[state.currentTurnIndex];
    // Simulate a late-game state: empty pile, 4 discards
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

  test("discarding the last card wins the game -> phase FINISHED", () => {
    const { engine, state } = playingState();
    const current = state.turnOrder[state.currentTurnIndex];
    const card = state.hands[current][0];
    state.hands[current] = [card];
    const next = engine.update(state, [
      { type: "ACT_DISCARD", playerId: current, cardId: card.id },
    ], 1);
    expect(next.phase).toBe("FINISHED");
    expect(next.winnerId).toBe(current);
    expect(next.discardPile[next.discardPile.length - 1].id).toBe(card.id);
  });

  test("validateInput rejects out-of-turn inputs and unknown cards", () => {
    const { engine, state } = playingState();
    const current = state.turnOrder[state.currentTurnIndex];
    const other = state.turnOrder.find(p => p !== current)!;
    expect(engine.validateInput({ playerId: other, username: other }, draw(other), state)).toBe(false);
    expect(engine.validateInput({ playerId: current, username: current }, draw(current), state)).toBe(true);
    expect(engine.validateInput({ playerId: current, username: current },
      { type: "ACT_DISCARD", playerId: current, cardId: "NOT_A_CARD" }, state)).toBe(false);
    expect(engine.validateInput({ playerId: current, username: current },
      { type: "ACT_DISCARD", playerId: current, cardId: state.hands[current][0].id }, state)).toBe(true);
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

// The tick-for-tick parity suite against the legacy engine proved this port before
// the legacy packages were deleted (see git history, FOUNDATION PR7/PR8). The pinned
// goldens below carry the regression burden from here on.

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

  const PINNED_HASH = 1448713554;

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
  });
});
