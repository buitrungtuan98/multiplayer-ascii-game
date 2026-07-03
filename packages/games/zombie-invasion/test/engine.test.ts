import { describe, expect, test } from "bun:test";
import { ZombieGameEngine as LegacyEngine } from "@ascii-game/game-logic-zombie";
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

describe("behavioral parity with the legacy engine", () => {
  // Same scripted MOVE sequence through both engines; zombie chase positions and
  // hero positions must match tick for tick (the port preserves semantics; only
  // the state shape and lifecycle changed). 200 ticks keeps the hero inside the
  // map — beyond the edge the port INTENTIONALLY diverges (clamp, F-37; the legacy
  // engine walks off the map). The clamp has its own test above.
  test("hero and zombie trajectories match the legacy engine over 200 in-bounds ticks", () => {
    const legacy = new LegacyEngine();
    let legacyState = legacy.initialize({ roomId: "t", gameId: "zombie-invasion", maxPlayers: 4, seed: 4242 });
    legacyState = legacy.update(legacyState, [{ type: "JOIN", playerId: "p1" }], 0);

    const ported = new ZombieEngine(CONFIG);
    let portedState = ported.initialize();
    portedState = ported.update(portedState, [join("p1"), start], 0);

    for (let tick = 1; tick <= 200; tick++) {
      const dirX = tick % 7 === 0 ? 1 : 0;
      const dirY = tick % 11 === 0 ? 1 : 0;
      const legacyInputs = (dirX || dirY) ? [{ type: "MOVE" as const, playerId: "p1", dirX, dirY }] : [];
      const portedInputs = (dirX || dirY) ? [move("p1", dirX as 0 | 1, dirY as 0 | 1)] : [];
      legacyState = legacy.update(legacyState, legacyInputs, tick);
      portedState = ported.update(portedState, portedInputs, tick);

      const lHero = legacyState.heroes[0];
      const pHero = portedState.entities.find(e => e.kind === "HERO")!;
      expect(pHero.x).toBe(lHero.x);
      expect(pHero.y).toBe(lHero.y);

      const lZombies = legacyState.zombies;
      const pZombies = portedState.entities.filter(e => e.kind === "ZOMBIE");
      expect(pZombies.length).toBe(lZombies.length);
      for (let i = 0; i < lZombies.length; i++) {
        expect(pZombies[i].x).toBe(lZombies[i].x);
        expect(pZombies[i].y).toBe(lZombies[i].y);
      }
    }
  });
});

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
