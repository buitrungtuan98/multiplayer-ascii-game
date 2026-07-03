/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { FixedPoint } from "@ascii-game/core-math";
import type { RoomInitConfig, SysInput } from "@ascii-game/shared-types";
import type { ScBalance, ScClientInput, ScStateV2 } from "@ascii-game/shared-types/games/starcraft-1";
import { runGolden } from "@ascii-game/game-engine-sdk";
import { ScEngine, scServer } from "../src/engine";
import { manifest } from "../src/manifest";

const CONFIG: RoomInitConfig<ScBalance> = {
  roomId: "t", gameId: "starcraft-1",
  maxPlayers: manifest.config.maxPlayers,
  minPlayersToStart: manifest.config.minPlayersToStart,
  seed: 4242,
  balance: manifest.config.balance,
  mapDimensions: manifest.config.mapDimensions,
};

const join = (p: string): SysInput => ({ type: "SYS_JOIN", playerId: p, username: p, kind: "HUMAN" });
const start: SysInput = { type: "SYS_START", playerId: "p1" };
const move = (p: string, entityId: string, targetX: number, targetY: number): ScClientInput =>
  ({ type: "MOVE_ENTITY", playerId: p, entityId, targetX, targetY });

function playingState(): { engine: ScEngine; state: ScStateV2 } {
  const engine = new ScEngine(CONFIG);
  let state = engine.initialize();
  state = engine.update(state, [join("p1"), start], 0);
  return { engine, state };
}

describe("ScEngine (SDK port)", () => {
  test("SYS_JOIN grants a base, 2 marines, 1 mutalisk and 50 minerals", () => {
    const { state } = playingState();
    expect(state.phase).toBe("PLAYING");
    const mine = state.entities.filter(e => e.ownerId === "p1");
    expect(mine.filter(e => e.kind === "BASE").length).toBe(1);
    expect(mine.filter(e => e.kind === "MARINE").length).toBe(2);
    expect(mine.filter(e => e.kind === "MUTALISK").length).toBe(1);
    expect(state.minerals["p1"]).toBe(50);
  });

  test("flyers move at double ground speed", () => {
    const { engine, state } = playingState();
    const marine = state.entities.find(e => e.kind === "MARINE")!;
    const muta = state.entities.find(e => e.kind === "MUTALISK")!;
    const far = FixedPoint.fromFloat(100);
    let s = engine.update(state, [
      move("p1", marine.id, far, marine.y),
      move("p1", muta.id, far, muta.y),
    ], 1);
    const mx0 = s.entities.find(e => e.id === marine.id)!.x;
    const fx0 = s.entities.find(e => e.id === muta.id)!.x;
    s = engine.update(s, [], 2);
    const marineStep = s.entities.find(e => e.id === marine.id)!.x - mx0;
    const flyerStep = s.entities.find(e => e.id === muta.id)!.x - fx0;
    expect(marineStep).toBe(CONFIG.balance.groundSpeedFixed);
    expect(flyerStep).toBe(marineStep * 2);
  });

  test("duplicate SYS_JOIN from the same player is a no-op reconnect", () => {
    const { engine, state } = playingState();
    const entityCount = state.entities.length;
    const s = engine.update(state, [join("p1")], 1);
    expect(s.seats.length).toBe(1);
    expect(s.entities.length).toBe(entityCount);
  });

  test("foreign MOVE_ENTITY is rejected (ownership check)", () => {
    const engine = new ScEngine(CONFIG);
    let state = engine.initialize();
    state = engine.update(state, [join("p1"), join("p2"), start], 0);
    const marine = state.entities.find(e => e.id === "marine_p1_0")!;
    const { x, y } = marine;
    // p2 tries to command p1's marine: validation says no, and even a smuggled
    // input is ignored by the reducer's own ownership check.
    const foreign = move("p2", "marine_p1_0", FixedPoint.fromFloat(20), FixedPoint.fromFloat(20));
    expect(engine.validateInput({ playerId: "p2", username: "p2" }, foreign, state)).toBe(false);
    state = engine.update(state, [foreign], 1);
    const after = state.entities.find(e => e.id === "marine_p1_0")!;
    expect(after.state).toBe("IDLE");
    expect(after.x).toBe(x);
    expect(after.y).toBe(y);
  });

  test("leaver's entities and minerals are removed by SYS_LEAVE", () => {
    const { engine, state } = playingState();
    const s = engine.update(state, [{ type: "SYS_LEAVE", playerId: "p1" } as SysInput], 1);
    expect(s.entities.length).toBe(0);
    expect(s.minerals["p1"]).toBeUndefined();
    expect(s.seats.length).toBe(0);
  });
});

// The scripted two-player session shared by the parity and golden tests: the same
// script the Phase-0 legacy golden ran.
const moveMarineP1 = move("p1", "marine_p1_0", FixedPoint.fromFloat(20), FixedPoint.fromFloat(20));
const moveMutaP2 = move("p2", "muta_p2_0", FixedPoint.fromFloat(3), FixedPoint.fromFloat(30));

// The tick-for-tick parity suite against the legacy engine proved this port before
// the legacy packages were deleted (see git history, FOUNDATION PR7/PR8). The pinned
// goldens below carry the regression burden from here on.

describe("golden master", () => {
  const script = {
    totalTicks: 150,
    inputsAt(tick: number): (ScClientInput | SysInput)[] {
      if (tick === 0) return [join("p1"), join("p2"), start];
      if (tick === 1) return [moveMarineP1];
      if (tick === 2) return [moveMutaP2];
      return [];
    },
  };

  const PINNED_HASH = 2620539356;

  test("pinned hash, double-run, snapshot round-trip", () => {
    const r = runGolden((c) => new ScEngine(c), CONFIG, script);
    console.log("SC_V2_GOLDEN_HASH", r.hash);
    expect(r.doubleRunOk).toBe(true);
    expect(r.roundTripOk).toBe(true);
    expect(r.hash).toBe(PINNED_HASH);
  });

  test("module wiring: schema validates and strips garbage", () => {
    expect(scServer.inputSchema.safeParse(
      { type: "MOVE_ENTITY", entityId: "marine_p1_0", targetX: 20000, targetY: 20000 },
    ).success).toBe(true);
    expect(scServer.inputSchema.safeParse(
      { type: "MOVE_ENTITY", entityId: "", targetX: 0, targetY: 0 },
    ).success).toBe(false);
    expect(scServer.inputSchema.safeParse(
      { type: "MOVE_ENTITY", entityId: "m", targetX: 999999, targetY: 0 },
    ).success).toBe(false);
    expect(scServer.inputSchema.safeParse(
      { type: "MOVE_ENTITY", entityId: "m", targetX: 1.5, targetY: 0 },
    ).success).toBe(false);
    expect(scServer.inputSchema.safeParse({ type: "TELEPORT", x: 1 }).success).toBe(false);
  });
});
