import { describe, expect, test } from "bun:test";
import { AoeGameEngine } from "../src/index";
import { FNV1a, FixedPoint } from "@ascii-game/core-math";
import type { AoeInput } from "@ascii-game/shared-types";

const CONFIG = { roomId: "golden", gameId: "aoe-1", maxPlayers: 8, seed: 4242 };

describe("AoeGameEngine", () => {
  test("initialize seeds 20 trees deterministically from the room seed", () => {
    const a = new AoeGameEngine().initialize(CONFIG);
    const b = new AoeGameEngine().initialize(CONFIG);
    expect(a.entities.filter(e => e.type === "TREE").length).toBe(20);
    expect(JSON.stringify(a.entities)).toBe(JSON.stringify(b.entities));
    const other = new AoeGameEngine().initialize({ ...CONFIG, seed: 1 });
    expect(JSON.stringify(other.entities)).not.toBe(JSON.stringify(a.entities));
  });

  test("JOIN grants a Town Center + 3 villagers and starts the game", () => {
    const engine = new AoeGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
    expect(state.status).toBe("PLAYING");
    expect(state.entities.filter(e => e.ownerId === "p1" && e.type === "TOWN_CENTER").length).toBe(1);
    expect(state.entities.filter(e => e.ownerId === "p1" && e.type === "VILLAGER").length).toBe(3);
  });

  test("MOVE_ENTITY walks a villager to its target and stops", () => {
    const engine = new AoeGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
    const villager = state.entities.find(e => e.ownerId === "p1" && e.type === "VILLAGER")!;
    const targetX = villager.x + FixedPoint.fromFloat(2);
    const targetY = villager.y;
    state = engine.update(state, [{
      type: "MOVE_ENTITY", playerId: "p1", entityId: villager.id, targetX, targetY,
    } as AoeInput], 1);
    for (let tick = 2; tick < 40; tick++) state = engine.update(state, [], tick);
    const moved = state.entities.find(e => e.id === villager.id)!;
    expect(moved.x).toBe(targetX);
    expect(moved.state).toBe("IDLE");
  });

  test("MOVE_ENTITY on a foreign unit is rejected by validateInput", () => {
    const engine = new AoeGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }, { type: "JOIN", playerId: "p2" }], 0);
    const enemyUnit = state.entities.find(e => e.ownerId === "p2" && e.type === "VILLAGER")!;
    const ok = engine.validateInput({ playerId: "p1", username: "" }, {
      type: "MOVE_ENTITY", playerId: "p1", entityId: enemyUnit.id, targetX: 0, targetY: 0,
    } as AoeInput, state);
    expect(ok).toBe(false);
  });
});

describe("golden master", () => {
  function runScript(): number {
    const engine = new AoeGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
    const villagerId = "v_p1_0";
    state = engine.update(state, [{
      type: "MOVE_ENTITY", playerId: "p1",
      entityId: villagerId, targetX: FixedPoint.fromFloat(10), targetY: FixedPoint.fromFloat(12),
    } as AoeInput], 1);
    for (let tick = 2; tick <= 150; tick++) state = engine.update(state, [], tick);
    return FNV1a.hash(new TextEncoder().encode(JSON.stringify(state)).buffer as ArrayBuffer);
  }

  const PINNED_HASH = 377885647;

  test("same seed + same script reproduces the pinned state hash (double-run)", () => {
    const first = runScript();
    const second = runScript();
    console.log("AOE_GOLDEN_HASH", first);
    expect(second).toBe(first);
    expect(first).toBe(PINNED_HASH);
  });
});
