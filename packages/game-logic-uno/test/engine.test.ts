import { describe, expect, test } from "bun:test";
import { UnoGameEngine } from "../src/index";
import { FNV1a } from "@ascii-game/core-math";
import type { UnoGameState, UnoInput } from "@ascii-game/shared-types";

const CONFIG = { roomId: "golden", gameId: "uno", maxPlayers: 10, seed: 4242 };

function freshGame(players: string[]): { engine: UnoGameEngine; state: UnoGameState } {
  const engine = new UnoGameEngine();
  let state = engine.initialize(CONFIG);
  for (const p of players) {
    state = engine.update(state, [{ type: "ACT_JOIN", playerId: p }], 0);
  }
  return { engine, state };
}

describe("UnoGameEngine", () => {
  test("initialize builds a full shuffled 108-card deck", () => {
    const engine = new UnoGameEngine();
    const state = engine.initialize(CONFIG);
    expect(state.drawPile.length).toBe(108);
    expect(state.status).toBe("WAITING");
    // Same seed -> same shuffle order
    const again = new UnoGameEngine().initialize(CONFIG);
    expect(again.drawPile.map(c => c.id)).toEqual(state.drawPile.map(c => c.id));
  });

  test("JOIN deals 7 cards; second player starts the game with an open card", () => {
    const { state } = freshGame(["p1", "p2"]);
    expect(state.players.length).toBe(2);
    expect(state.players[0].hand.length).toBe(7);
    expect(state.players[1].hand.length).toBe(7);
    expect(state.status).toBe("PLAYING");
    expect(state.discardPile.length).toBe(1);
    expect(state.drawPile.length).toBe(108 - 14 - 1);
  });

  test("ACT_DRAW adds a card and advances the turn", () => {
    const { engine, state } = freshGame(["p1", "p2"]);
    const current = state.players[state.currentTurnIndex].playerId;
    const next = engine.update(state, [{ type: "ACT_DRAW", playerId: current }], 0);
    expect(next.players.find(p => p.playerId === current)!.hand.length).toBe(8);
    expect(next.currentTurnIndex).not.toBe(state.currentTurnIndex);
  });

  test("empty draw pile is refilled from the discard pile, keeping its top card (F-36c)", () => {
    const { engine, state } = freshGame(["p1", "p2"]);
    const current = state.players[state.currentTurnIndex].playerId;
    // Simulate a late-game state: empty pile, 4 discards
    state.drawPile = [];
    state.discardPile = state.players[state.currentTurnIndex].hand.splice(0, 3)
      .concat(state.discardPile);
    const topBefore = state.discardPile[state.discardPile.length - 1];
    const discardCount = state.discardPile.length;

    const next = engine.update(state, [{ type: "ACT_DRAW", playerId: current }], 0);
    expect(next.discardPile.length).toBe(1);
    expect(next.discardPile[0].id).toBe(topBefore.id);
    // one card drawn from the (discardCount - 1) recycled cards
    expect(next.drawPile.length).toBe(discardCount - 1 - 1);
  });

  test("draw with nothing to recycle still advances the turn (no soft-lock)", () => {
    const { engine, state } = freshGame(["p1", "p2"]);
    const current = state.players[state.currentTurnIndex].playerId;
    state.drawPile = [];
    state.discardPile = state.discardPile.slice(-1); // only the top card
    const before = state.currentTurnIndex;
    const next = engine.update(state, [{ type: "ACT_DRAW", playerId: current }], 0);
    expect(next.currentTurnIndex).not.toBe(before);
  });

  test("discarding the last card wins the game", () => {
    const { engine, state } = freshGame(["p1", "p2"]);
    const idx = state.currentTurnIndex;
    const current = state.players[idx];
    current.hand = [current.hand[0]];
    const next = engine.update(state, [{
      type: "ACT_DISCARD", playerId: current.playerId, cardId: current.hand[0].id,
    } as UnoInput], 0);
    expect(next.status).toBe("FINISHED");
    expect(next.winnerId).toBe(current.playerId);
  });
});

describe("golden master", () => {
  // Deterministic script: 2 players join, then 40 alternating draws.
  function runScript(): number {
    const engine = new UnoGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "ACT_JOIN", playerId: "p1" }], 0);
    state = engine.update(state, [{ type: "ACT_JOIN", playerId: "p2" }], 0);
    for (let i = 0; i < 40; i++) {
      const current = state.players[state.currentTurnIndex].playerId;
      state = engine.update(state, [{ type: "ACT_DRAW", playerId: current }], 0);
    }
    return FNV1a.hash(new TextEncoder().encode(JSON.stringify(state)).buffer as ArrayBuffer);
  }

  const PINNED_HASH = 1396935718;

  test("same seed + same script reproduces the pinned state hash (double-run)", () => {
    const first = runScript();
    const second = runScript(); // fresh engine: catches hidden instance state (F-32)
    console.log("UNO_GOLDEN_HASH", first);
    expect(second).toBe(first);
    expect(first).toBe(PINNED_HASH);
  });
});
