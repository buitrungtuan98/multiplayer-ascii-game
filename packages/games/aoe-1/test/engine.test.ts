import { describe, expect, test } from "bun:test";
import { FixedPoint } from "@ascii-game/core-math";
import type { RoomInitConfig, SysInput } from "@ascii-game/shared-types";
import type { AoeBalance, AoeClientInput, AoeStateV2 } from "@ascii-game/shared-types/games/aoe-1";
import { runGolden } from "@ascii-game/game-engine-sdk";
import { AoeEngine, aoeServer } from "../src/engine";
import { manifest } from "../src/manifest";

const CONFIG: RoomInitConfig<AoeBalance> = {
  roomId: "t", gameId: "aoe-1",
  maxPlayers: manifest.config.maxPlayers,
  minPlayersToStart: manifest.config.minPlayersToStart,
  seed: 4242,
  balance: manifest.config.balance,
  mapDimensions: manifest.config.mapDimensions,
};

const join = (p: string): SysInput => ({ type: "SYS_JOIN", playerId: p, username: p, kind: "HUMAN" });
const start: SysInput = { type: "SYS_START", playerId: "p1" };
const move = (p: string, entityId: string, targetX: number, targetY: number): AoeClientInput =>
  ({ type: "MOVE_ENTITY", playerId: p, entityId, targetX, targetY });

function playingState(): { engine: AoeEngine; state: AoeStateV2 } {
  const engine = new AoeEngine(CONFIG);
  let state = engine.initialize();
  state = engine.update(state, [join("p1"), start], 0);
  return { engine, state };
}

describe("AoeEngine (SDK port)", () => {
  test("tree layout is deterministic per seed", () => {
    const a = new AoeEngine(CONFIG).initialize();
    const b = new AoeEngine(CONFIG).initialize();
    expect(a.entities.filter(e => e.kind === "TREE").length).toBe(20);
    expect(JSON.stringify(a.entities)).toBe(JSON.stringify(b.entities));
    const other = new AoeEngine({ ...CONFIG, seed: 1 }).initialize();
    expect(JSON.stringify(other.entities)).not.toBe(JSON.stringify(a.entities));
  });

  test("join grants a Town Center + 3 villagers and start resources", () => {
    const { state } = playingState();
    expect(state.phase).toBe("PLAYING");
    expect(state.entities.filter(e => e.ownerId === "p1" && e.kind === "TOWN_CENTER").length).toBe(1);
    expect(state.entities.filter(e => e.ownerId === "p1" && e.kind === "VILLAGER").length).toBe(3);
    expect(state.resources["p1"]).toEqual({ wood: 200, food: 200 });
  });

  test("MOVE_ENTITY walks a villager to its target and stops", () => {
    const { engine, state } = playingState();
    const villager = state.entities.find(e => e.ownerId === "p1" && e.kind === "VILLAGER")!;
    const targetX = villager.x + FixedPoint.fromFloat(2);
    const targetY = villager.y;
    let s = engine.update(state, [move("p1", villager.id, targetX, targetY)], 1);
    for (let tick = 2; tick < 40; tick++) s = engine.update(s, [], tick);
    const moved = s.entities.find(e => e.id === villager.id)!;
    expect(moved.x).toBe(targetX);
    expect(moved.state).toBe("IDLE");
  });

  test("MOVE_ENTITY on a foreign unit is rejected by validateInput", () => {
    const engine = new AoeEngine(CONFIG);
    let state = engine.initialize();
    state = engine.update(state, [join("p1"), join("p2"), start], 0);
    const enemyUnit = state.entities.find(e => e.ownerId === "p2" && e.kind === "VILLAGER")!;
    const ok = engine.validateInput(
      { playerId: "p1", username: "" },
      move("p1", enemyUnit.id, 0, 0),
      state,
    );
    expect(ok).toBe(false);
  });

  test("SYS_LEAVE removes the leaver's entities and resources", () => {
    const { engine, state } = playingState();
    const s = engine.update(state, [{ type: "SYS_LEAVE", playerId: "p1" } as SysInput], 1);
    expect(s.entities.filter(e => e.ownerId === "p1").length).toBe(0);
    expect(s.resources["p1"]).toBeUndefined();
    expect(s.seats.length).toBe(0);
    expect(s.entities.filter(e => e.kind === "TREE").length).toBe(20); // neutral map stays
  });
});

// The tick-for-tick parity suite against the legacy engine proved this port before
// the legacy packages were deleted (see git history, FOUNDATION PR7/PR8). The pinned
// goldens below carry the regression burden from here on.

describe("golden master", () => {
  const script = {
    totalTicks: 150,
    inputsAt(tick: number): (AoeClientInput | SysInput)[] {
      if (tick === 0) return [join("p1"), start];
      if (tick === 1) return [move("p1", "v_p1_0", FixedPoint.fromFloat(10), FixedPoint.fromFloat(12))];
      return [];
    },
  };

  const PINNED_HASH = 3180275421;

  test("pinned hash, double-run, snapshot round-trip", () => {
    const r = runGolden((c) => new AoeEngine(c), CONFIG, script);
    console.log("AOE_V2_GOLDEN_HASH", r.hash);
    expect(r.doubleRunOk).toBe(true);
    expect(r.roundTripOk).toBe(true);
    expect(r.hash).toBe(PINNED_HASH);
  });

  test("module wiring: schema validates and strips garbage", () => {
    expect(aoeServer.inputSchema.safeParse({ type: "MOVE_ENTITY", entityId: "v_p1_0", targetX: 10000, targetY: 12000 }).success).toBe(true);
    expect(aoeServer.inputSchema.safeParse({ type: "MOVE_ENTITY", entityId: "", targetX: 0, targetY: 0 }).success).toBe(false);
    expect(aoeServer.inputSchema.safeParse({ type: "MOVE_ENTITY", entityId: "v", targetX: 999999, targetY: 0 }).success).toBe(false);
    expect(aoeServer.inputSchema.safeParse({ type: "TELEPORT", x: 1 }).success).toBe(false);
  });
});
