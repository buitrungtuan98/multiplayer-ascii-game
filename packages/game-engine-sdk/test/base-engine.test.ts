import { describe, expect, test } from "bun:test";
import type { PRNG } from "@ascii-game/core-math";
import type { BaseGameState, BaseInput, RoomInitConfig, Seat } from "@ascii-game/shared-types";
import { BaseGameEngine, MovementSystem, canonicalSerialize, runGolden } from "../src/index";
import type { Entity } from "@ascii-game/shared-types";

// Minimal stub game: players accumulate a score each tick; MOVE adds rng noise.
interface StubState extends BaseGameState {
  scores: Record<string, number>;
}
type StubInput = BaseInput & { type: "BUMP" };
type StubBalance = { bumpValue: number };

class StubEngine extends BaseGameEngine<StubState, StubInput> {
  protected initState(_rng: PRNG): Omit<StubState, keyof BaseGameState> {
    return { scores: {} };
  }
  protected onPlayerJoin(state: StubState, seat: Seat): void {
    state.scores[seat.playerId] = 0;
  }
  protected onPlayerLeave(state: StubState, seat: Seat): void {
    delete state.scores[seat.playerId];
  }
  protected reduce(state: StubState, inputs: StubInput[], _tick: number, rng: PRNG): StubState {
    for (const input of inputs) {
      state.scores[input.playerId] += (this.config.balance as StubBalance).bumpValue + rng.rangeFixed(0, 4);
    }
    return state;
  }
  protected isGameOver(state: StubState): boolean {
    return Object.values(state.scores).some(s => s >= 100);
  }
}

const CONFIG: RoomInitConfig<StubBalance> = {
  roomId: "t", gameId: "stub", maxPlayers: 4, minPlayersToStart: 2,
  seed: 99, balance: { bumpValue: 10 },
};

const join = (p: string) => ({ type: "SYS_JOIN", playerId: p, username: p, kind: "HUMAN" } as const);

describe("BaseGameEngine lifecycle", () => {
  test("initialize starts in LOBBY with rngState set", () => {
    const s = new StubEngine(CONFIG).initialize();
    expect(s.phase).toBe("LOBBY");
    expect(s.rngState).toBeGreaterThan(0);
    expect(s.seats).toEqual([]);
  });

  test("SYS_START is refused below minPlayersToStart and honored at it", () => {
    const e = new StubEngine(CONFIG);
    let s = e.initialize();
    s = e.update(s, [join("p1"), { type: "SYS_START", playerId: "p1" }], 0);
    expect(s.phase).toBe("LOBBY"); // 1 < minPlayersToStart 2
    s = e.update(s, [join("p2"), { type: "SYS_START", playerId: "p1" }], 1);
    expect(s.phase).toBe("PLAYING");
  });

  test("SYS_JOIN seats a player once; duplicate JOIN reconnects instead", () => {
    const e = new StubEngine(CONFIG);
    let s = e.initialize();
    s = e.update(s, [join("p1"), join("p1")], 0);
    expect(s.seats.length).toBe(1);
    s.seats[0].connected = false;
    s = e.update(s, [join("p1")], 1);
    expect(s.seats[0].connected).toBe(true);
  });

  test("SYS_LEAVE runs the cleanup hook and removes the seat", () => {
    const e = new StubEngine(CONFIG);
    let s = e.initialize();
    s = e.update(s, [join("p1"), join("p2")], 0);
    s = e.update(s, [{ type: "SYS_LEAVE", playerId: "p1" }], 1);
    expect(s.seats.map(x => x.playerId)).toEqual(["p2"]);
    expect(s.scores["p1"]).toBeUndefined();
  });

  test("game inputs are ignored outside PLAYING; validateInput guards phase + seat + identity", () => {
    const e = new StubEngine(CONFIG);
    let s = e.initialize();
    s = e.update(s, [join("p1"), join("p2")], 0);
    s = e.update(s, [{ type: "BUMP", playerId: "p1" }], 1); // still LOBBY
    expect(s.scores["p1"]).toBe(0);
    expect(e.validateInput({ playerId: "p1", username: "" }, { type: "BUMP", playerId: "p1" }, s)).toBe(false);
    s = e.update(s, [{ type: "SYS_START", playerId: "p1" }], 2);
    expect(e.validateInput({ playerId: "p1", username: "" }, { type: "BUMP", playerId: "p1" }, s)).toBe(true);
    expect(e.validateInput({ playerId: "p1", username: "" }, { type: "BUMP", playerId: "p2" }, s)).toBe(false);
    expect(e.validateInput({ playerId: "ghost", username: "" }, { type: "BUMP", playerId: "ghost" }, s)).toBe(false);
  });

  test("phase flips to FINISHED when isGameOver", () => {
    const e = new StubEngine(CONFIG);
    let s = e.initialize();
    s = e.update(s, [join("p1"), join("p2"), { type: "SYS_START", playerId: "p1" }], 0);
    for (let t = 1; t < 12; t++) s = e.update(s, [{ type: "BUMP", playerId: "p1" }], t);
    expect(s.phase).toBe("FINISHED");
  });
});

describe("canonicalSerialize", () => {
  test("is insertion-order independent", () => {
    expect(canonicalSerialize({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } }))
      .toBe(canonicalSerialize({ a: { c: [3, { e: 5, f: 4 }], d: 2 }, b: 1 }));
  });
});

describe("MovementSystem", () => {
  test("stepToward moves along the dominant axis and arrives exactly", () => {
    const e: Entity = { id: "u", kind: "U", ownerId: "p", x: 0, y: 0, hp: 1, state: "MOVE", targetX: 450, targetY: 100 };
    const steps: boolean[] = [];
    for (let i = 0; i < 10 && !steps[steps.length - 1]; i++) steps.push(MovementSystem.stepToward(e, 200));
    expect(e.x).toBe(450);
    expect(e.y).toBe(100);
    expect(steps[steps.length - 1]).toBe(true);
  });

  test("clampToMap keeps entities in bounds", () => {
    const e: Entity = { id: "u", kind: "U", ownerId: "p", x: -50, y: 99999, hp: 1, state: "IDLE" };
    MovementSystem.clampToMap(e, { x: 1000, y: 1000 });
    expect(e.x).toBe(0);
    expect(e.y).toBe(1000);
  });
});

describe("golden harness", () => {
  const script = {
    totalTicks: 6,
    inputsAt(tick: number) {
      if (tick === 0) return [join("p1"), join("p2"), { type: "SYS_START", playerId: "p1" } as const];
      return [{ type: "BUMP", playerId: tick % 2 ? "p1" : "p2" } as StubInput];
    },
  };

  test("double-run and round-trip hold for a compliant engine, and hashes are reproducible", () => {
    const r = runGolden((c) => new StubEngine(c), CONFIG, script);
    expect(r.doubleRunOk).toBe(true);
    expect(r.roundTripOk).toBe(true);
    expect(runGolden((c) => new StubEngine(c), CONFIG, script).hash).toBe(r.hash);
  });

  test("round-trip check catches authoritative state hidden on the engine instance", () => {
    // Deliberately non-compliant: keeps its own RNG on the instance instead of using
    // the rehydrated one — the harness's mid-script restart onto a fresh instance
    // resets the rogue stream, so the outcome diverges and roundTripOk fails.
    class RogueRngEngine extends StubEngine {
      private rogue = 12345;
      protected override reduce(state: StubState, inputs: StubInput[], _tick: number, _rng: PRNG): StubState {
        for (const input of inputs) {
          this.rogue = (this.rogue * 16807) % 2147483647;
          state.scores[input.playerId] += this.rogue % 7;
        }
        return state;
      }
      protected override isGameOver(): boolean { return false; }
    }
    const r = runGolden((c) => new RogueRngEngine(c), CONFIG, script);
    expect(r.doubleRunOk).toBe(true);   // run-to-run replay still matches…
    expect(r.roundTripOk).toBe(false);  // …but snapshot-restore does not: contract violated
  });
});
