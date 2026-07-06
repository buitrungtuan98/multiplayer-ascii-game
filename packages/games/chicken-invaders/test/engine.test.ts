import { describe, expect, test } from "bun:test";
import { canonicalSerialize, runGolden } from "@ascii-game/game-engine-sdk";
import type { RoomInitConfig, SysInput } from "@ascii-game/shared-types";
import type {
  ChickenInvadersBalance, ChickenInvadersClientInput, ChickenInvadersStateV3,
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

function playingState(): { engine: ChickenInvadersEngine; state: ChickenInvadersStateV3 } {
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
    const slot = { id: 5, slotCol: 3, slotRow: 1, hp: 2000, k: 0 };
    const wave = {
      index: 1, mode: "FORMATION" as const, patternId: PATTERN.WHEEL, phaseTick: 123,
      speedPermille: 1000, hpScalePermille: 1000,
      chickens: [slot], diveChickenId: -1, graceUntilTick: 0, endTick: 0,
    };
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
    state.wave.chickens = [{ id: 999, slotCol: 0, slotRow: 0, hp: BAL.shotDamage, k: 0 }]; // 1 shot kills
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

  test("cleared level → grace → next level, tougher; level 5 is a MINI-BOSS", () => {
    const { engine, state } = playingState();
    state.wave.chickens = [];
    let s = engine.update(state, [], 100);
    expect(s.wave.graceUntilTick).toBe(100 + BAL.waveGraceTicks);

    s = engine.update(s, [], 100 + BAL.waveGraceTicks);
    expect(s.wave.index).toBe(2);
    // Level-2 grunt hp follows the campaign curve, not the legacy per-wave step.
    expect(s.wave.chickens.find(c => c.k === 0)!.hp).toBeGreaterThan(BAL.chickenBaseHp);

    // Force-clear levels 2→4; the 5th spawn is a mini-boss with a grunt escort.
    let tick = 100 + BAL.waveGraceTicks;
    for (let lvl = 2; lvl < 5; lvl++) {
      s.wave.chickens = [];
      s.boss = null;
      tick += 10;
      s = engine.update(s, [], tick);          // registers grace
      tick = s.wave.graceUntilTick;
      s = engine.update(s, [], tick);          // spawns the next level
    }
    expect(s.wave.index).toBe(5);
    expect(s.wave.mode).toBe("MINI_BOSS");
    expect(s.boss).not.toBeNull();
    expect(s.boss!.kind).toBe("MINI");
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

describe("held-state input model (ROADMAP 4B-5)", () => {
  test("MOVE_DIR applies shipSpeed every tick until released; release stops exactly", () => {
    const { engine, state } = playingState();
    const x0 = state.players[0].x;
    let s = engine.update(state, [{ type: "MOVE_DIR", playerId: "p1", dir: 1 }], 1);
    for (let t = 2; t <= 5; t++) s = engine.update(s, [], t);
    expect(s.players[0].x).toBe(x0 + 5 * BAL.shipSpeedFixed); // ticks 1..5 all moved
    s = engine.update(s, [{ type: "MOVE_DIR", playerId: "p1", dir: 0 }], 6);
    const xStop = s.players[0].x;
    s = engine.update(s, [], 7);
    expect(s.players[0].x).toBe(xStop);
  });

  test("MOVE_TO walks to the target, clamps overshoot, and yields to MOVE_DIR", () => {
    const { engine, state } = playingState();
    const me = state.players[0];
    me.x = 10000;
    const target = 10000 + 2 * BAL.shipSpeedFixed + 700; // arrives on the 3rd tick, partial step
    let s = engine.update(state, [{ type: "MOVE_TO", playerId: "p1", x: target }], 1);
    s = engine.update(s, [], 2);
    expect(s.players[0].x).toBe(10000 + 2 * BAL.shipSpeedFixed);
    s = engine.update(s, [], 3);
    expect(s.players[0].x).toBe(target); // exact arrival, no oscillation
    s = engine.update(s, [], 4);
    expect(s.players[0].x).toBe(target);

    // Keyboard intent overrides the pointer target.
    s = engine.update(s, [{ type: "MOVE_DIR", playerId: "p1", dir: -1 }], 5);
    expect(s.players[0].moveTargetX).toBe(-1);
    expect(s.players[0].x).toBe(target - BAL.shipSpeedFixed);
  });

  test("SET_AUTOFIRE fires on its own tick, then on every cooldown boundary; off stops", () => {
    const { engine, state } = playingState();
    state.wave.chickens = []; // keep shots alive and countable
    let s = engine.update(state, [{ type: "SET_AUTOFIRE", playerId: "p1", on: true }], 1);
    expect(s.playerShots.length).toBe(1); // same-tick first shot
    const cd = BAL.fireCooldownTicks[0];
    for (let t = 2; t <= 1 + cd; t++) s = engine.update(s, [], t);
    expect(s.playerShots.length).toBe(2); // second volley exactly at cooldown expiry
    s = engine.update(s, [{ type: "SET_AUTOFIRE", playerId: "p1", on: false }], 2 + cd);
    // Live shots get culled off-screen, so count creations via entity ids instead.
    const idAfterOff = s.nextEntityId;
    for (let t = 3 + cd; t < 20 + cd; t++) s = engine.update(s, [], t);
    expect(s.nextEntityId).toBe(idAfterOff); // nothing new after off
  });

  test("final death clears held movement and autofire", () => {
    const { engine, state } = playingState();
    const me = state.players[0];
    me.lives = 1;
    me.heldDir = 1;
    me.autoFire = true;
    state.wave.chickens = [];
    state.eggs.push({ id: 1, x: me.x + BAL.shipSpeedFixed, y: BAL.shipYFixed - BAL.eggFallSpeedFixed });
    const s = engine.update(state, [], 1);
    expect(s.players[0].lives).toBe(0);
    expect(s.players[0].heldDir).toBe(0);
    expect(s.players[0].autoFire).toBe(false);
    expect(s.players[0].moveTargetX).toBe(-1);
  });

  test("a disconnected seat's held intent is gated (no drift through the grace window)", () => {
    const { engine, state } = playingState();
    const me = state.players[0];
    let s = engine.update(state, [{ type: "MOVE_DIR", playerId: "p1", dir: 1 }], 1);
    const x1 = s.players[0].x;
    s.seats.find(se => se.playerId === "p1")!.connected = false; // what Room.disconnect does
    s = engine.update(s, [], 2);
    expect(s.players[0].x).toBe(x1); // held, but not applied while disconnected
    s.seats.find(se => se.playerId === "p1")!.connected = true;
    s = engine.update(s, [], 3);
    expect(s.players[0].x).toBe(x1 + BAL.shipSpeedFixed); // resumes on reconnect
    expect(me).toBeDefined();
  });
});

describe("campaign engine behavior (ROADMAP 4B-6)", () => {
  // Drive to a target level by force-clearing and jumping the grace timer.
  function atLevel(target: number, opts?: { startLevel?: number }): { engine: ChickenInvadersEngine; state: ChickenInvadersStateV3 } {
    const cfg = opts?.startLevel ? { ...CONFIG, gameOptions: { startLevel: opts.startLevel } } : CONFIG;
    const engine = new ChickenInvadersEngine(cfg);
    let s = engine.update(engine.initialize(), [join("p1"), start], 0);
    let tick = 1;
    while (s.wave.index < target) {
      s.wave.chickens = [];
      s.boss = null;
      s.wave.endTick = 0; // short-circuit any bonus timer
      s = engine.update(s, [], tick++);        // register grace / clear bonus
      if (s.wave.graceUntilTick > 0) { tick = s.wave.graceUntilTick; s = engine.update(s, [], tick++); }
    }
    return { engine, state: s };
  }

  test("startLevel resumes at the requested level (clamped 1..100)", () => {
    expect(new ChickenInvadersEngine({ ...CONFIG, gameOptions: { startLevel: 50 } })
      .update(new ChickenInvadersEngine(CONFIG).initialize(), [join("p1"), start], 0).wave.index).toBe(50);
    // Clamp: 0 → 1, 250 → 100.
    const lo = new ChickenInvadersEngine({ ...CONFIG, gameOptions: { startLevel: 0 } });
    expect(lo.update(lo.initialize(), [join("p1"), start], 0).wave.index).toBe(1);
    const hi = new ChickenInvadersEngine({ ...CONFIG, gameOptions: { startLevel: 250 } });
    expect(hi.update(hi.initialize(), [join("p1"), start], 0).wave.index).toBe(100);
  });

  test("mini-boss (L5) = ×5 grunt hp; main boss (L10) = ×15", () => {
    const mini = atLevel(5).state;
    expect(mini.boss?.kind).toBe("MINI");
    const grunt5 = BAL.chickenBaseHp * 1632 / 1000; // hpMult(5)=1632
    expect(mini.boss!.maxHp).toBe(Math.floor(grunt5) * 5);

    const main = atLevel(10).state;
    expect(main.boss?.kind).toBe("MAIN");
    const grunt10 = Math.floor(BAL.chickenBaseHp * 2512 / 1000); // hpMult(10)=2512
    expect(main.boss!.maxHp).toBe(grunt10 * 15);
  });

  test("main boss switches to the spread pattern below 50% hp (enrage derived from hp)", () => {
    const { engine, state } = atLevel(10);
    const boss = state.boss!;
    // Above 50%: aimed single/burst eggs, no wide spread in one tick.
    boss.hp = boss.maxHp;
    boss.nextFireTick = 5;
    let s = engine.update(state, [], 5);
    expect(s.eggs.length).toBeLessThanOrEqual(1);

    // Below 50%: a single fire tick emits the full spread volley.
    s.boss!.hp = Math.floor(s.boss!.maxHp / 2) - 1;
    s.boss!.nextFireTick = 20;
    s.eggs = [];
    s = engine.update(s, [], 20);
    expect(s.eggs.length).toBe(BAL.mainBossSpreadCount);
  });

  test("clearing the final level (100) is VICTORY, not defeat", () => {
    const { engine, state } = atLevel(100);
    state.wave.chickens = [];
    state.boss = null;
    const s = engine.update(state, [], state.tick + 1);
    expect(s.outcome).toBe("VICTORY");
    expect(s.phase).toBe("FINISHED");
  });

  test("bonus meteor round spawns only meteors and ends on its timer", () => {
    const { engine, state } = atLevel(11);
    expect(state.wave.mode).toBe("BONUS_METEOR");
    expect(state.wave.endTick).toBeGreaterThan(state.tick);
    let s = state;
    for (let i = 0; i < 120; i++) s = engine.update(s, [], s.tick + 1);
    expect(s.meteors.length).toBeGreaterThan(0); // meteors rained
    expect(s.wave.chickens.length).toBe(0);      // and nothing else
    // Run past the timer → level advances (grace scheduled) and meteors cleared.
    let guard = 0;
    while (s.wave.index === 11 && guard++ < 800) s = engine.update(s, [], s.tick + 1);
    expect(s.wave.index).toBeGreaterThan(11);
  });

  test("FOOD accumulates to a bonus missile and life; SHIELD grants timed invuln", () => {
    const { engine, state } = playingState();
    const me = state.players[0];
    state.wave.chickens = [];
    me.missiles = 0; me.lives = 1; me.x = 40000;
    // Drop 12 food onto the ship → +1 missile at the 12th.
    for (let i = 0; i < BAL.foodPerMissile; i++) {
      state.drops.push({ id: 1000 + i, x: me.x, y: BAL.shipYFixed - BAL.dropFallSpeedFixed, kind: "FOOD" });
    }
    let s = engine.update(state, [], 1);
    expect(s.players[0].food).toBe(BAL.foodPerMissile);
    expect(s.players[0].missiles).toBe(1);

    // SHIELD → invulnerable to an egg that would otherwise kill.
    s.players[0].shieldUntil = 0;
    s.drops.push({ id: 2000, x: s.players[0].x, y: BAL.shipYFixed - BAL.dropFallSpeedFixed, kind: "SHIELD" });
    s = engine.update(s, [], 2);
    expect(s.players[0].shieldUntil).toBeGreaterThan(2);
    const livesBefore = s.players[0].lives;
    s.eggs.push({ id: 3000, x: s.players[0].x, y: BAL.shipYFixed - BAL.eggFallSpeedFixed });
    s = engine.update(s, [], 3);
    expect(s.players[0].lives).toBe(livesBefore); // shield absorbed it
  });
});

describe("difficulty presets (ROADMAP 4B+)", () => {
  const spawn = (difficulty?: "EASY" | "HARD") => {
    const cfg = difficulty ? { ...CONFIG, gameOptions: { difficulty } } : CONFIG;
    const engine = new ChickenInvadersEngine(cfg);
    return engine.update(engine.initialize(), [join("p1"), start], 0);
  };

  test("starting lives: EASY +1, NORMAL default, HARD -1", () => {
    expect(spawn("EASY").players[0].lives).toBe(BAL.livesStart + 1);
    expect(spawn().players[0].lives).toBe(BAL.livesStart);
    expect(spawn("HARD").players[0].lives).toBe(BAL.livesStart - 1);
  });

  test("enemy durability scales EASY < NORMAL < HARD (hpScale + grunt hp)", () => {
    const easy = spawn("EASY").wave;
    const normal = spawn().wave;
    const hard = spawn("HARD").wave;
    expect(normal.hpScalePermille).toBe(1000); // NORMAL is the identity path
    expect(easy.hpScalePermille).toBeLessThan(1000);
    expect(hard.hpScalePermille).toBeGreaterThan(1000);
    const grunt = (w: typeof easy) => w.chickens.find(c => c.k === 0)!.hp;
    expect(grunt(easy)).toBeLessThan(grunt(normal));
    expect(grunt(normal)).toBeLessThan(grunt(hard));
  });

  test("NORMAL serializes byte-for-byte like an unconfigured room (no golden re-pin)", () => {
    // The golden-safety claim, asserted directly: gameOptions.difficulty === 'NORMAL'
    // must take the identity path and leak no state field vs. no gameOptions at all.
    const withNormal = new ChickenInvadersEngine({ ...CONFIG, gameOptions: { difficulty: "NORMAL" } });
    const plain = new ChickenInvadersEngine(CONFIG);
    let a = withNormal.update(withNormal.initialize(), [join("p1"), start], 0);
    let b = plain.update(plain.initialize(), [join("p1"), start], 0);
    for (let t = 1; t <= 60; t++) {
      a = withNormal.update(a, [fire("p1"), move("p1", 1)], t);
      b = plain.update(b, [fire("p1"), move("p1", 1)], t);
    }
    expect(canonicalSerialize(a)).toBe(canonicalSerialize(b));
  });
});

describe("weapons + overheat (ROADMAP 4B-7)", () => {
  const setAutofire = (p: string, on: boolean): ChickenInvadersClientInput => ({ type: "SET_AUTOFIRE", playerId: p, on });

  test("each weapon fires its signature volley shape", () => {
    const shots = (type: "BLASTER" | "SPREAD" | "LASER" | "TESLA", level: 1 | 2 | 3 | 4) => {
      const { engine, state } = playingState();
      state.wave.chickens = []; // let projectiles live
      state.players[0].weaponType = type;
      state.players[0].weaponLevel = level;
      const s = engine.update(state, [fire("p1")], 1);
      return s.playerShots.filter(sh => sh.ownerId === "p1");
    };
    expect(shots("BLASTER", 4).length).toBe(BAL.weapons.BLASTER.pellets![3]); // 5 parallel
    const spread = shots("SPREAD", 4);
    expect(spread.length).toBe(BAL.weapons.SPREAD.pellets![3]);
    expect(spread.some(s => (s.vx ?? 0) !== 0)).toBe(true); // fans out
    const laser = shots("LASER", 1);
    expect(laser.length).toBe(1);
    expect(laser[0].pierceLeft).toBe(BAL.weapons.LASER.pierce![0]); // pierces
    expect(shots("TESLA", 1).length).toBe(0); // hitscan — no projectile
  });

  test("TESLA chains damage across nearby enemies and records arcs", () => {
    const { engine, state } = playingState();
    const me = state.players[0];
    me.weaponType = "TESLA"; me.weaponLevel = 4; // chains 4
    me.x = 40000;
    // Cluster three low-hp chickens near the ship's column.
    state.wave.chickens = [
      { id: 1, slotCol: 3, slotRow: 2, hp: 10, k: 0 },
      { id: 2, slotCol: 4, slotRow: 2, hp: 10, k: 0 },
      { id: 3, slotCol: 5, slotRow: 2, hp: 10, k: 0 },
    ];
    const before = state.wave.chickens.length;
    const s = engine.update(state, [fire("p1")], 1);
    expect(s.wave.chickens.length).toBeLessThan(before); // chained kills
    expect(s.arcs.length).toBeGreaterThan(0);            // client render data
  });

  test("LASER pierces multiple enemies with one shot (single hit each)", () => {
    const { engine, state } = playingState();
    const me = state.players[0];
    me.weaponType = "LASER"; me.weaponLevel = 4; me.x = 40000;
    // Two chickens stacked in the beam's column.
    const col = 4;
    state.wave.chickens = [
      { id: 1, slotCol: col, slotRow: 0, hp: 10, k: 0 },
      { id: 2, slotCol: col, slotRow: 1, hp: 10, k: 0 },
    ];
    me.x = chickenPos(state.wave.chickens[0], state.wave, BAL, MAP).x;
    let s = engine.update(state, [fire("p1")], 1);
    for (let t = 2; t < 30 && s.wave.chickens.length > 0; t++) s = engine.update(s, [], t);
    expect(s.wave.chickens.length).toBe(0); // the one beam took both
  });

  test("sustained autofire overheats and locks the gun, then recovers", () => {
    const { engine, state } = playingState();
    state.wave.chickens = [];
    // A heavy weapon (LASER L4: heat 130/shot, cd 6) builds heat faster than it
    // cools, so sustained fire overheats. A weak BLASTER L1 intentionally never
    // does — that asymmetry is the point of the mechanic.
    state.players[0].weaponType = "LASER";
    state.players[0].weaponLevel = 4;
    let s = engine.update(state, [setAutofire("p1", true)], 1);
    // Fire until overheat locks (heat gauge hits 1000).
    let tick = 2, locked = false;
    for (; tick < 400 && !locked; tick++) {
      s = engine.update(s, [], tick);
      if (s.players[0].overheatUntil > tick) locked = true;
    }
    expect(locked).toBe(true);
    expect(s.players[0].heat).toBe(1000);
    // While locked, no new shots come out.
    const idAtLock = s.nextEntityId;
    s = engine.update(s, [], tick);
    expect(s.nextEntityId).toBe(idAtLock);
    // Release the trigger, then run past the lock: heat cools and the lock clears
    // (leaving autofire on would just re-overheat — that's correct behavior).
    const until = s.players[0].overheatUntil;
    s = engine.update(s, [setAutofire("p1", false)], tick + 1);
    for (let t = tick + 2; t <= until + 5; t++) s = engine.update(s, [], t);
    expect(s.players[0].overheatUntil).toBeLessThanOrEqual(until);
    expect(s.players[0].heat).toBeLessThan(1000);
  });

  test("GIFT: same type levels up (cap 4); different type switches keeping level; death drops a level", () => {
    const { engine, state } = playingState();
    const me = state.players[0];
    me.weaponType = "BLASTER"; me.weaponLevel = 2; me.x = 40000;
    state.wave.chickens = [];
    const dropAt = (kind: "GIFT", wt: "BLASTER" | "SPREAD") =>
      state.drops.push({ id: state.nextEntityId++, x: me.x, y: BAL.shipYFixed - BAL.dropFallSpeedFixed, kind, weaponType: wt });

    dropAt("GIFT", "BLASTER");
    let s = engine.update(state, [], 1);
    expect(s.players[0].weaponType).toBe("BLASTER");
    expect(s.players[0].weaponLevel).toBe(3); // same type → +1

    s.drops.push({ id: 9001, x: s.players[0].x, y: BAL.shipYFixed - BAL.dropFallSpeedFixed, kind: "GIFT", weaponType: "SPREAD" });
    s = engine.update(s, [], 2);
    expect(s.players[0].weaponType).toBe("SPREAD");
    expect(s.players[0].weaponLevel).toBe(3); // switch keeps level

    // Death drops a level, keeps the type.
    s.eggs.push({ id: 9100, x: s.players[0].x, y: BAL.shipYFixed - BAL.eggFallSpeedFixed });
    s = engine.update(s, [], 3);
    expect(s.players[0].weaponType).toBe("SPREAD");
    expect(s.players[0].weaponLevel).toBe(2);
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

  // Re-pinned for weapons + overheat (ROADMAP 4B-7): heat state and the GIFT
  // weapon-type PRNG roll change the serialized shape and RNG order. BLASTER L1
  // is behaviorally identical (1 pellet, dmg 1000) — the behavior suites hold.
  // History: 2c 2312572947 → V3 1025261457 → campaign 3464001 → weapons 1919520767
  // (includes the per-tick arcs reset that bounds tesla render state).
  // Deferred cleanup optimization 1578750246
  const PINNED_HASH = 1578750246;

  test("pinned hash, double-run, snapshot round-trip", () => {
    const r = runGolden((c) => new ChickenInvadersEngine(c), CONFIG, script);
    console.log("CHICKEN_GOLDEN_HASH", r.hash);
    expect(r.doubleRunOk).toBe(true);
    expect(r.roundTripOk).toBe(true);
    expect(r.hash).toBe(PINNED_HASH);
  });

  // Difficulty presets (ROADMAP 4B+) are config-resident: the round-trip re-supplies
  // gameOptions via config, so each preset is independently deterministic and its
  // behavior is locked here. EASY/HARD MUST differ from NORMAL (the multipliers bite),
  // and NORMAL keeps the same hash above (proving no re-pin was needed).
  const PINNED_EASY = 1757765000;
  const PINNED_HARD = 3026663339;
  test("difficulty variants are deterministic and diverge from NORMAL", () => {
    const run = (difficulty: "EASY" | "HARD") =>
      runGolden((c) => new ChickenInvadersEngine(c), { ...CONFIG, gameOptions: { difficulty } }, script);
    const easy = run("EASY");
    const hard = run("HARD");
    console.log("CHICKEN_GOLDEN_HASH_EASY", easy.hash, "HARD", hard.hash);
    expect(easy.doubleRunOk && easy.roundTripOk).toBe(true);
    expect(hard.doubleRunOk && hard.roundTripOk).toBe(true);
    expect(easy.hash).not.toBe(PINNED_HASH);
    expect(hard.hash).not.toBe(PINNED_HASH);
    expect(easy.hash).not.toBe(hard.hash);
    expect(easy.hash).toBe(PINNED_EASY);
    expect(hard.hash).toBe(PINNED_HARD);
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
