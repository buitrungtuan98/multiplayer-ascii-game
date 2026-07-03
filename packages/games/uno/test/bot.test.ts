import { describe, expect, test } from "bun:test";
import { PRNG } from "@ascii-game/core-math";
import type { BotDifficulty, RoomInitConfig, SysInput } from "@ascii-game/shared-types";
import type { UnoBalance, UnoCardV2, UnoClientInput, UnoStateV2 } from "@ascii-game/shared-types/games/uno";
import { createUnoBot, getBotView } from "../src/bot";
import { UnoEngine } from "../src/engine";
import { manifest } from "../src/manifest";

const CONFIG: RoomInitConfig<UnoBalance> = {
  roomId: "t", gameId: "uno",
  maxPlayers: manifest.config.maxPlayers,
  minPlayersToStart: manifest.config.minPlayersToStart,
  seed: 777,
  balance: manifest.config.balance,
};

const card = (id: string, color: UnoCardV2["color"], value: UnoCardV2["value"]): UnoCardV2 =>
  ({ id, color, value });

function playingState(players: string[]): { engine: UnoEngine; state: UnoStateV2 } {
  const engine = new UnoEngine(CONFIG);
  let state = engine.initialize();
  state = engine.update(state, [
    ...players.map((p): SysInput => ({ type: "SYS_JOIN", playerId: p, username: p, kind: "BOT" })),
    { type: "SYS_START", playerId: players[0] },
  ], 0);
  return { engine, state };
}

function botFor(playerId: string, difficulty: BotDifficulty) {
  return createUnoBot({ seatId: 0, playerId, username: playerId, kind: "BOT", connected: true }, difficulty, CONFIG);
}

describe("uno bot", () => {
  test("every difficulty emits engine-valid inputs for an entire game", () => {
    for (const difficulty of ["EASY", "MEDIUM", "HARD", "INSANE"] as BotDifficulty[]) {
      const { engine, state: s0 } = playingState(["b0", "b1"]);
      let state = s0;
      const bots = {
        b0: { c: botFor("b0", difficulty), prng: PRNG.fromState(101) },
        b1: { c: botFor("b1", difficulty), prng: PRNG.fromState(202) },
      };
      let turns = 0;
      while (state.phase === "PLAYING" && turns < 500) {
        turns++;
        const current = state.turnOrder[state.currentTurnIndex] as keyof typeof bots;
        const input = bots[current].c.onTurn!(state, turns, bots[current].prng);
        expect(input).not.toBeNull();
        expect(engine.validateInput({ playerId: current, username: "" }, input!, state)).toBe(true);
        state = engine.update(state, [input!], turns);
      }
      expect(state.phase).toBe("FINISHED"); // liveness at every tier
    }
  });

  test("decisions are deterministic in (state, prng)", () => {
    const { state } = playingState(["b0", "b1"]);
    const a = botFor("b0", "HARD").onTurn!(structuredClone(state), 1, PRNG.fromState(555));
    const b = botFor("b0", "HARD").onTurn!(structuredClone(state), 1, PRNG.fromState(555));
    expect(a).toEqual(b);
  });

  test("fairness: decisions are invariant under opponent hand contents (sizes visible, cards not)", () => {
    const { state } = playingState(["b0", "o1"]);
    state.currentTurnIndex = state.turnOrder.indexOf("b0");
    state.discardPile = [card("RED_5_1", "RED", "5")];
    state.currentColor = "RED";
    state.hands["b0"] = [card("RED_1_1", "RED", "1"), card("BLUE_5_1", "BLUE", "5"), card("WILD_0", "WILD", "WILD")];

    const variantA = structuredClone(state);
    variantA.hands["o1"] = [card("GREEN_2_1", "GREEN", "2"), card("GREEN_3_1", "GREEN", "3")];
    const variantB = structuredClone(state);
    variantB.hands["o1"] = [card("YELLOW_9_1", "YELLOW", "9"), card("WILD_DRAW_4_0", "WILD", "WILD_DRAW_4")];

    for (const difficulty of ["MEDIUM", "HARD", "INSANE"] as BotDifficulty[]) {
      const a = botFor("b0", difficulty).onTurn!(variantA, 1, PRNG.fromState(99));
      const b = botFor("b0", difficulty).onTurn!(variantB, 1, PRNG.fromState(99));
      expect(a).toEqual(b);
    }
    // The view itself only exposes counts.
    const view = getBotView(variantA, "b0");
    expect(view.handCounts["o1"]).toBe(2);
    expect((view as unknown as Record<string, unknown>)["hands"]).toBeUndefined();
  });

  test("MEDIUM+ declares the most common color of the remaining hand on a wild", () => {
    const { state } = playingState(["b0", "o1"]);
    state.currentTurnIndex = state.turnOrder.indexOf("b0");
    state.discardPile = [card("GREEN_5_1", "GREEN", "5")];
    state.currentColor = "GREEN";
    state.hands["b0"] = [
      card("WILD_0", "WILD", "WILD"),
      card("BLUE_1_1", "BLUE", "1"),
      card("BLUE_2_1", "BLUE", "2"),
      card("RED_1_2", "RED", "1"),
    ];
    const input = botFor("b0", "MEDIUM").onTurn!(state, 1, PRNG.fromState(1234));
    expect(input).toEqual({
      type: "ACT_DISCARD", playerId: "b0", cardId: "WILD_0", declaredColor: "BLUE",
    } as UnoClientInput);
  });

  test("draws when no legal move exists", () => {
    const { state } = playingState(["b0", "o1"]);
    state.currentTurnIndex = state.turnOrder.indexOf("b0");
    state.discardPile = [card("GREEN_5_1", "GREEN", "5")];
    state.currentColor = "GREEN";
    state.hands["b0"] = [card("BLUE_1_1", "BLUE", "1"), card("RED_2_1", "RED", "2")];
    const input = botFor("b0", "HARD").onTurn!(state, 1, PRNG.fromState(42));
    expect(input).toEqual({ type: "ACT_DRAW", playerId: "b0" });
  });
});
