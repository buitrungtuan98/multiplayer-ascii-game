import { describe, expect, test } from "bun:test";
import { ScGameEngine } from "../src/index";
import { FNV1a, FixedPoint } from "@ascii-game/core-math";
import type { ScInput } from "@ascii-game/shared-types";

const CONFIG = { roomId: "golden", gameId: "starcraft-1", maxPlayers: 8, seed: 4242 };

describe("ScGameEngine", () => {
  test("JOIN grants a base, 2 marines, 1 mutalisk and starts the game", () => {
    const engine = new ScGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
    expect(state.status).toBe("PLAYING");
    const mine = state.entities.filter(e => e.ownerId === "p1");
    expect(mine.filter(e => e.type === "BASE").length).toBe(1);
    expect(mine.filter(e => e.type === "MARINE").length).toBe(2);
    expect(mine.filter(e => e.type === "MUTALISK").length).toBe(1);
    expect(state.players[0].minerals).toBe(50);
  });

  test("flyers move at double ground speed", () => {
    const engine = new ScGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
    const marine = state.entities.find(e => e.type === "MARINE")!;
    const muta = state.entities.find(e => e.type === "MUTALISK")!;
    const far = FixedPoint.fromFloat(100);
    state = engine.update(state, [
      { type: "MOVE_ENTITY", playerId: "p1", entityId: marine.id, targetX: far, targetY: marine.y } as ScInput,
      { type: "MOVE_ENTITY", playerId: "p1", entityId: muta.id, targetX: far, targetY: muta.y } as ScInput,
    ], 1);
    const mx0 = state.entities.find(e => e.id === marine.id)!.x;
    const fx0 = state.entities.find(e => e.id === muta.id)!.x;
    state = engine.update(state, [], 2);
    const marineStep = state.entities.find(e => e.id === marine.id)!.x - mx0;
    const flyerStep = state.entities.find(e => e.id === muta.id)!.x - fx0;
    expect(flyerStep).toBe(marineStep * 2);
  });

  test("duplicate JOIN from the same player is a no-op", () => {
    const engine = new ScGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
    const count = state.entities.length;
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 1);
    expect(state.entities.length).toBe(count);
    expect(state.players.length).toBe(1);
  });
});

describe("golden master", () => {
  function runScript(): number {
    const engine = new ScGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }, { type: "JOIN", playerId: "p2" }], 0);
    state = engine.update(state, [{
      type: "MOVE_ENTITY", playerId: "p1",
      entityId: "marine_p1_0", targetX: FixedPoint.fromFloat(20), targetY: FixedPoint.fromFloat(20),
    } as ScInput], 1);
    state = engine.update(state, [{
      type: "MOVE_ENTITY", playerId: "p2",
      entityId: "muta_p2_0", targetX: FixedPoint.fromFloat(3), targetY: FixedPoint.fromFloat(30),
    } as ScInput], 2);
    for (let tick = 3; tick <= 150; tick++) state = engine.update(state, [], tick);
    return FNV1a.hash(new TextEncoder().encode(JSON.stringify(state)).buffer as ArrayBuffer);
  }

  const PINNED_HASH = 856884133;

  test("same seed + same script reproduces the pinned state hash (double-run)", () => {
    const first = runScript();
    const second = runScript();
    console.log("SC_GOLDEN_HASH", first);
    expect(second).toBe(first);
    expect(first).toBe(PINNED_HASH);
  });
});
