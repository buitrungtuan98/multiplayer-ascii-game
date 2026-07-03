import { describe, expect, test } from "bun:test";
import type { RoomInitConfig, SysInput, ZombieBalance, ZombieClientInput, ZombieStateV2 } from "@ascii-game/shared-types";
import { runGolden } from "@ascii-game/game-engine-sdk";
import { ZombieEngine, zombieServer } from "../src/engine";
import { manifest } from "../src/manifest";

const CONFIG: RoomInitConfig<ZombieBalance> = {
  roomId: "t", gameId: "zombie-invasion",
  maxPlayers: manifest.config.maxPlayers,
  minPlayersToStart: manifest.config.minPlayersToStart,
  seed: 4242,
  balance: manifest.config.balance,
  mapDimensions: manifest.config.mapDimensions,
};

const join = (p: string): SysInput => ({ type: "SYS_JOIN", playerId: p, username: p, kind: "HUMAN" });
const start: SysInput = { type: "SYS_START", playerId: "p1" };
const move = (p: string, dx: -1 | 0 | 1, dy: -1 | 0 | 1): ZombieClientInput =>
  ({ type: "MOVE", playerId: p, dirX: dx, dirY: dy });

function playingState(): { engine: ZombieEngine; state: ZombieStateV2 } {
  const engine = new ZombieEngine(CONFIG);
  let state = engine.initialize();
  state = engine.update(state, [join("p1"), start], 0);
  return { engine, state };
}

describe("ZombieEngine (SDK port)", () => {
  test("solo room starts via SYS_START (minPlayersToStart = 1)", () => {
    const { state } = playingState();
    expect(state.phase).toBe("PLAYING");
    expect(state.entities.filter(e => e.kind === "HERO").length).toBe(1);
  });

  test("MOVE applies balance speed and clamps to the map (F-37)", () => {
    const { engine, state } = playingState();
    const hero = state.entities.find(e => e.kind === "HERO")!;
    const x0 = hero.x;
    let s = engine.update(state, [move("p1", 1, 0)], 1);
    expect(s.entities.find(e => e.kind === "HERO")!.x).toBe(x0 + CONFIG.balance.heroMoveSpeedFixed);
    // Push far right: never exceeds the map edge
    for (let t = 2; t < 60; t++) s = engine.update(s, [move("p1", 1, 0)], t);
    expect(s.entities.find(e => e.kind === "HERO")!.x).toBeLessThanOrEqual(CONFIG.mapDimensions!.x);
  });

  test("zombies spawn on the balance interval with deterministic string ids", () => {
    const { engine } = playingState();
    let { state } = playingState();
    for (let t = 1; t <= 90; t++) state = engine.update(state, [], t);
    const zombies = state.entities.filter(e => e.kind === "ZOMBIE");
    expect(zombies.length).toBe(4); // ticks 0, 30, 60, 90
    expect(zombies.map(z => z.id)).toEqual(["z1", "z2", "z3", "z4"]);
  });

  test("leaver's hero is removed by SYS_LEAVE", () => {
    const { engine, state } = playingState();
    const s = engine.update(state, [{ type: "SYS_LEAVE", playerId: "p1" } as SysInput], 1);
    expect(s.entities.filter(e => e.kind === "HERO").length).toBe(0);
    expect(s.seats.length).toBe(0);
  });
});

// The tick-for-tick parity suite against the legacy engine proved this port before
// the legacy packages were deleted (see git history, FOUNDATION PR7/PR8). The pinned
// goldens below carry the regression burden from here on.

describe("golden master", () => {
  const script = {
    totalTicks: 300,
    inputsAt(tick: number) {
      if (tick === 0) return [join("p1"), start];
      const out: (ZombieClientInput | SysInput)[] = [];
      if (tick % 7 === 0) out.push(move("p1", 1, 0));
      if (tick % 11 === 0) out.push(move("p1", 0, 1));
      return out;
    },
  };

  const PINNED_HASH = 3729433285;

  test("pinned hash, double-run, snapshot round-trip", () => {
    const r = runGolden((c) => new ZombieEngine(c), CONFIG, script);
    console.log("ZOMBIE_V2_GOLDEN_HASH", r.hash);
    expect(r.doubleRunOk).toBe(true);
    expect(r.roundTripOk).toBe(true);
    expect(r.hash).toBe(PINNED_HASH);
  });

  test("module wiring: schema validates and strips garbage", () => {
    expect(zombieServer.inputSchema.safeParse({ type: "MOVE", dirX: 1, dirY: 0 }).success).toBe(true);
    expect(zombieServer.inputSchema.safeParse({ type: "MOVE", dirX: 99, dirY: 0 }).success).toBe(false);
    expect(zombieServer.inputSchema.safeParse({ type: "TELEPORT", x: 1 }).success).toBe(false);
  });
});
