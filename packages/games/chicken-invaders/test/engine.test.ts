import { describe, expect, test } from "bun:test";
import { runGolden } from "@ascii-game/game-engine-sdk";
import type { RoomInitConfig, SysInput } from "@ascii-game/shared-types";
import type {
  ChickenInvadersBalance, ChickenInvadersClientInput, ChickenInvadersStateV2,
} from "@ascii-game/shared-types/games/chicken-invaders";
import {
  ChickenInvadersEngine, chickenInvadersServer, chickenPos, diveOffset, formationOrigin, PATTERN,
} from "../src/engine";
import { manifest } from "../src/manifest";

const CONFIG: RoomInitConfig<ChickenInvadersBalance> = {
  roomId: "t", gameId: "chicken-invaders",
  maxPlayers: manifest.config.maxPlayers,
  minPlayersToStart: manifest.config.minPlayersToStart,
  seed: 4242,
  balance: manifest.config.balance,
  mapDimensions: manifest.config.mapDimensions,
};
const BAL = CONFIG.balance;
const MAP = CONFIG.mapDimensions!;

const join = (p: string): SysInput => ({ type: "SYS_JOIN", playerId: p, username: p, kind: "HUMAN" });
const start: SysInput = { type: "SYS_START", playerId: "p1" };
const move = (p: string, dx: -1 | 0 | 1): ChickenInvadersClientInput => ({ type: "MOVE", playerId: p, dx });
const fire = (p: string): ChickenInvadersClientInput => ({ type: "FIRE", playerId: p });

function playingState(): { engine: ChickenInvadersEngine; state: ChickenInvadersStateV2 } {
  const engine = new ChickenInvadersEngine(CONFIG);
  let state = engine.initialize();
  state = engine.update(state, [join("p1"), start], 0);
  return { engine, state };
}

describe("formation patterns (pure integer functions — design §2)", () => {
  test("SWAY oscillates within its amplitude and descends to the cap", () => {
    const xs: number[] = [];
    for (let t = 0; t < BAL.swayPeriodTicks * 2; t++) {
      const o = formationOrigin(PATTERN.SWAY, t, BAL, MAP);
      xs.push(o.x);
      expect(o.y).toBeLessThanOrEqual(8000 + BAL.descentMaxFixed);
    }
    const center = formationOrigin(PATTERN.SWAY, 0, BAL, MAP).x + BAL.swayAmplitudeFixed;
    expect(Math.max(...xs)).toBeLessThanOrEqual(center + BAL.swayAmplitudeFixed);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(center - 2 * BAL.swayAmplitudeFixed);
    expect(new Set(xs).size).toBeGreaterThan(10); // it actually moves
  });

  test("WHEEL orbits inside its radius without Math.sin", () => {
    const c0 = formationOrigin(PATTERN.WHEEL, 0, BAL, MAP);
    for (let t = 0; t < BAL.wheelPeriodTicks; t += 7) {
      const o = formationOrigin(PATTERN.WHEEL, t, BAL, MAP);
      expect(Math.abs(o.x - c0.x)).toBeLessThanOrEqual(2 * BAL.wheelRadiusFixed);
      expect(Math.abs(o.y - c0.y)).toBeLessThanOrEqual(2 * BAL.wheelRadiusFixed + BAL.descentMaxFixed);
    }
  });

  test("DIVE offset starts near 0 and reaches full depth mid-arc", () => {
    expect(diveOffset(0, BAL)).toBeLessThanOrEqual(2); // integer rounding
    const mid = diveOffset(Math.floor(BAL.divePeriodTicks / 2), BAL);
    expect(mid).toBeGreaterThanOrEqual(BAL.diveDepthFixed - 2);
    expect(diveOffset(BAL.divePeriodTicks - 1, BAL)).toBeLessThan(BAL.diveDepthFixed / 10);
  });

  test("identical inputs give identical positions (derived, no drift)", () => {
    const slot = { id: 5, slotCol: 3, slotRow: 1, hp: 2000 };
    const wave = { index: 1, patternId: PATTERN.WHEEL, phaseTick: 123, chickens: [slot], diveChickenId: -1, graceUntilTick: 0 };
    expect(chickenPos(slot, wave, BAL, MAP)).toEqual(chickenPos(slot, wave, BAL, MAP));
  });
});

describe("ChickenInvadersEngine", () => {
  test("START spawns wave 1 with a full formation; join places a ship", () => {
    const { state } = playingState();
    expect(state.phase).toBe("PLAYING");
    expect(state.wave.index).toBe(1);
    expect(state.wave.chickens.length).toBe(BAL.formationCols * BAL.formationRows);
    expect(state.players.length).toBe(1);
    expect(state.players[0].lives).toBe(BAL.livesStart);
  });

  test("MOVE clamps to the map; FIRE respects the weapon cooldown", () => {
    const { engine, state } = playingState();
    let s = state;
    for (let t = 1; t <= 80; t++) s = engine.update(s, [move("p1", -1)], t);
    expect(s.players[0].x).toBe(0);

    // Two FIREs in one tick: only one volley (L1 ⇒ 1 shot) — minus any that
    // already flew off screen (none: shots need ~18 ticks to cross the map).
    s = engine.update(s, [fire("p1"), fire("p1")], 81);
    expect(s.playerShots.filter(sh => sh.ownerId === "p1").length).toBe(1);
  });

  test("shots kill chickens: score and formation shrink", () => {
    const { engine, state } = playingState();
    const me = state.players[0];
    state.wave.chickens = [{ id: 999, slotCol: 0, slotRow: 0, hp: BAL.shotDamage }]; // 1 shot kills
    const pos = chickenPos(state.wave.chickens[0], state.wave, BAL, MAP);
    me.x = pos.x;

    let s = engine.update(state, [fire("p1")], 1);
    for (let t = 2; t < 40 && s.wave.chickens.length > 0; t++) {
      // Keep the ship tracking the (moving) chicken column so the shot's flight
      // isn't the variable under test.
      if (s.wave.chickens.length > 0) {
        const p = chickenPos(s.wave.chickens[0], s.wave, BAL, MAP);
        s.players[0].x = p.x;
      }
      s = engine.update(s, [fire("p1")], t);
    }
    expect(s.wave.chickens.length).toBe(0);
    expect(s.players[0].score).toBe(BAL.scoreTable.chicken);
  });

  test("an egg hit costs a life + a weapon level and grants respawn invulnerability", () => {
    const { engine, state } = playingState();
    const me = state.players[0];
    me.weaponLevel = 3;
    state.wave.chickens = []; // no interference
    state.eggs.push({ id: 1, x: me.x, y: BAL.shipYFixed - BAL.eggFallSpeedFixed }); // hits next step

    let s = engine.update(state, [], 1);
    expect(s.players[0].lives).toBe(BAL.livesStart - 1);
    expect(s.players[0].weaponLevel).toBe(2);
    expect(s.players[0].respawnUntil).toBe(1 + BAL.respawnTicks);

    // While respawning: eggs pass through (invulnerable).
    s.eggs.push({ id: 2, x: s.players[0].x, y: BAL.shipYFixed - BAL.eggFallSpeedFixed });
    s = engine.update(s, [], 2);
    expect(s.players[0].lives).toBe(BAL.livesStart - 1);
  });

  test("USE_MISSILE clears eggs and blasts the formation", () => {
    const { engine, state } = playingState();
    state.eggs.push({ id: 90001, x: 1000, y: 1000 }, { id: 90002, x: 2000, y: 2000 });
    const chickens = state.wave.chickens.length;
    const s = engine.update(state, [{ type: "USE_MISSILE", playerId: "p1" }], 1);
    expect(s.eggs.length).toBe(0);
    expect(s.wave.chickens.length).toBe(0); // missileDamage ≫ wave-1 hp
    expect(s.players[0].missiles).toBe(0);
    expect(s.players[0].score).toBe(chickens * BAL.scoreTable.chicken);
  });

  test("cleared wave → grace → next wave, tougher; wave 5 is a BOSS", () => {
    const { engine, state } = playingState();
    state.wave.chickens = [];
    let s = engine.update(state, [], 100);
    expect(s.wave.graceUntilTick).toBe(100 + BAL.waveGraceTicks);

    s = engine.update(s, [], 100 + BAL.waveGraceTicks);
    expect(s.wave.index).toBe(2);
    expect(s.wave.chickens[0].hp).toBe(BAL.chickenBaseHp + BAL.chickenHpPerWave);

    // Force-clear waves 2→4; the 5th spawn is a boss.
    let tick = 100 + BAL.waveGraceTicks;
    for (let wave = 2; wave < 5; wave++) {
      s.wave.chickens = [];
      tick += 10;
      s = engine.update(s, [], tick);          // registers grace
      tick = s.wave.graceUntilTick;
      s = engine.update(s, [], tick);          // spawns the next wave
    }
    expect(s.wave.index).toBe(5);
    expect(s.boss).not.toBeNull();
    expect(s.boss!.hp).toBe(BAL.bossBaseHp);
    expect(s.wave.chickens.length).toBe(0);
  });

  test("all players out of lives → FINISHED; dead players' inputs are rejected", () => {
    const { engine, state } = playingState();
    state.players[0].lives = 1;
    state.wave.chickens = [];
    state.eggs.push({ id: 1, x: state.players[0].x, y: BAL.shipYFixed - BAL.eggFallSpeedFixed });
    const s = engine.update(state, [], 1);
    expect(s.players[0].lives).toBe(0);
    expect(s.phase).toBe("FINISHED");
    expect(engine.validateInput({ playerId: "p1", username: "p1" }, fire("p1"), s)).toBe(false);
  });
});

describe("golden master", () => {
  const script = {
    totalTicks: 400,
    inputsAt(tick: number): (ChickenInvadersClientInput | SysInput)[] {
      if (tick === 0) return [join("p1"), start];
      const out: (ChickenInvadersClientInput | SysInput)[] = [];
      if (tick % 3 === 0) out.push(fire("p1"));
      if (tick % 5 === 0) out.push(move("p1", tick % 10 === 0 ? -1 : 1));
      if (tick === 200) out.push({ type: "USE_MISSILE", playerId: "p1" });
      return out;
    },
  };

  const PINNED_HASH = 2312572947; // pinned at the title's first release (2c)

  test("pinned hash, double-run, snapshot round-trip", () => {
    const r = runGolden((c) => new ChickenInvadersEngine(c), CONFIG, script);
    console.log("CHICKEN_GOLDEN_HASH", r.hash);
    expect(r.doubleRunOk).toBe(true);
    expect(r.roundTripOk).toBe(true);
    expect(r.hash).toBe(PINNED_HASH);
  });

  test("module wiring: schema validates and strips garbage", () => {
    expect(chickenInvadersServer.inputSchema.safeParse({ type: "MOVE", dx: 1 }).success).toBe(true);
    expect(chickenInvadersServer.inputSchema.safeParse({ type: "MOVE", dx: 5 }).success).toBe(false);
    expect(chickenInvadersServer.inputSchema.safeParse({ type: "FIRE" }).success).toBe(true);
    expect(chickenInvadersServer.inputSchema.safeParse({ type: "USE_MISSILE" }).success).toBe(true);
    expect(chickenInvadersServer.inputSchema.safeParse({ type: "NUKE" }).success).toBe(false);
    expect(chickenInvadersServer.createBot).toBeDefined();
  });
});
