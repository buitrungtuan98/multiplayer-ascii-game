import { describe, expect, test } from "bun:test";
import { ZombieGameEngine } from "../src/index";
import { FNV1a, FixedPoint } from "@ascii-game/core-math";
import type { ZombieInput } from "@ascii-game/shared-types";

const CONFIG = { roomId: "golden", gameId: "zombie-invasion", maxPlayers: 4, seed: 4242 };

describe("ZombieGameEngine", () => {
  test("JOIN spawns a hero at (50,50) and starts the game", () => {
    const engine = new ZombieGameEngine();
    let state = engine.initialize(CONFIG);
    expect(state.status).toBe("WAITING");
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
    expect(state.status).toBe("PLAYING");
    expect(state.heroes.length).toBe(1);
    expect(state.heroes[0].x).toBe(FixedPoint.fromFloat(50));
  });

  test("MOVE shifts the hero by the hardcoded speed (1500/axis — F-33 divergence)", () => {
    const engine = new ZombieGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
    const x0 = state.heroes[0].x;
    state = engine.update(state, [{ type: "MOVE", playerId: "p1", dirX: 1, dirY: 0 } as ZombieInput], 1);
    expect(state.heroes[0].x).toBe(x0 + 1500);
  });

  test("zombies spawn every 30 ticks and are capped at 500 (engine cap, not config's 5000 — F-20)", () => {
    const engine = new ZombieGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
    for (let tick = 1; tick <= 90; tick++) {
      state = engine.update(state, [], tick);
    }
    expect(state.zombies.length).toBe(4); // ticks 0 (join tick), 30, 60, 90
  });

  test("zombies advance toward the first hero via the flow field", () => {
    const engine = new ZombieGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
    for (let tick = 1; tick <= 60; tick++) state = engine.update(state, [], tick);
    const z = state.zombies[0];
    // Spawned at (0,0); hero sits at grid (50,50) -> the zombie must have moved off origin
    expect(z.x + z.y).toBeGreaterThan(0);
  });
});

describe("golden master", () => {
  function runScript(): number {
    const engine = new ZombieGameEngine();
    let state = engine.initialize(CONFIG);
    state = engine.update(state, [{ type: "JOIN", playerId: "p1" }], 0);
    for (let tick = 1; tick <= 300; tick++) {
      const inputs: ZombieInput[] = [];
      if (tick % 7 === 0) inputs.push({ type: "MOVE", playerId: "p1", dirX: 1, dirY: 0 } as ZombieInput);
      if (tick % 11 === 0) inputs.push({ type: "MOVE", playerId: "p1", dirX: 0, dirY: 1 } as ZombieInput);
      state = engine.update(state, inputs, tick);
    }
    return FNV1a.hash(new TextEncoder().encode(JSON.stringify(state)).buffer as ArrayBuffer);
  }

  const PINNED_HASH = 4167878298;

  test("same seed + same script reproduces the pinned state hash (double-run)", () => {
    const first = runScript();
    const second = runScript();
    console.log("ZOMBIE_GOLDEN_HASH", first);
    expect(second).toBe(first);
    expect(first).toBe(PINNED_HASH);
  });
});
