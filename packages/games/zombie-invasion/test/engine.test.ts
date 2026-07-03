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
const BAL = CONFIG.balance;

const join = (p: string): SysInput => ({ type: "SYS_JOIN", playerId: p, username: p, kind: "HUMAN" });
const start: SysInput = { type: "SYS_START", playerId: "p1" };
const move = (p: string, dx: -1 | 0 | 1, dy: -1 | 0 | 1): ZombieClientInput =>
  ({ type: "MOVE", playerId: p, dirX: dx, dirY: dy });
const shoot = (p: string, x: number, y: number): ZombieClientInput =>
  ({ type: "SHOOT", playerId: p, targetX: x, targetY: y });

function playingState(): { engine: ZombieEngine; state: ZombieStateV2 } {
  const engine = new ZombieEngine(CONFIG);
  let state = engine.initialize();
  state = engine.update(state, [join("p1"), start], 0);
  return { engine, state };
}

/** Freeze wave spawning so combat tests stay surgical: pretend the quota is filled
 *  and park one zombie at a chosen spot (keeps grace from starting). */
function rigZombie(state: ZombieStateV2, x: number, y: number, hp = BAL.zombieHp): string {
  state.spawnedThisWave = BAL.baseWaveCount;
  state.entities = state.entities.filter(e => e.kind !== "ZOMBIE");
  const id = `z${state.nextEntityId++}`;
  state.entities.push({ id, kind: "ZOMBIE", ownerId: null, x, y, hp, state: "WALK" });
  return id;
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
    expect(s.entities.find(e => e.kind === "HERO")!.x).toBe(x0 + BAL.heroMoveSpeedFixed);
    for (let t = 2; t < 60; t++) s = engine.update(s, [move("p1", 1, 0)], t);
    expect(s.entities.find(e => e.kind === "HERO")!.x).toBeLessThanOrEqual(CONFIG.mapDimensions!.x);
  });

  test("zombies spawn on the balance interval, on the map PERIMETER (2b)", () => {
    const { engine } = playingState();
    let { state } = playingState();
    for (let t = 1; t <= 90; t++) state = engine.update(state, [], t);
    const zombies = state.entities.filter(e => e.kind === "ZOMBIE");
    expect(zombies.length).toBe(4); // ticks 0, 30, 60, 90
    expect(zombies.map(z => z.id)).toEqual(["z1", "z2", "z3", "z4"]);
    // Spawn positions sit on an edge... at spawn time. z4 just spawned this tick and
    // has taken exactly one flow-field step (≤ zombie speed) from its edge.
    const z4 = zombies.find(z => z.id === "z4")!;
    const map = CONFIG.mapDimensions!;
    const distToEdge = Math.min(z4.x, z4.y, map.x - z4.x, map.y - z4.y);
    expect(distToEdge).toBeLessThanOrEqual(BAL.zombieMoveSpeedFixed);
  });

  test("SHOOT: hitscan snaps to the aimed zombie, kills apply score and kills (2b)", () => {
    const { engine, state } = playingState();
    const hero = state.entities.find(e => e.kind === "HERO")!;
    const zid = rigZombie(state, hero.x + 10000, hero.y); // 10 units right, in range
    const hits = Math.ceil(BAL.zombieHp / BAL.shootDamage);

    let s = state;
    for (let i = 0; i < hits; i++) {
      const z = s.entities.find(e => e.id === zid);
      // aim exactly at the zombie's current position (it walks between shots)
      const tick = (i + 1) * BAL.shootCooldownTicks + 1; // hop past the cooldown, off the bite cadence
      s = engine.update(s, [shoot("p1", z!.x, z!.y)], tick);
    }
    expect(s.entities.find(e => e.id === zid)).toBeUndefined();
    expect(s.score).toBe(BAL.zombieKillScore);
    expect(s.kills["p1"]).toBe(1);
    expect(s.shots.length).toBe(1);           // last tick's tracer
    expect(s.shots[0].hitId).toBe(zid);
  });

  test("SHOOT respects the per-hero cooldown; a miss still consumes it", () => {
    const { engine, state } = playingState();
    const hero = state.entities.find(e => e.kind === "HERO")!;
    const zid = rigZombie(state, hero.x + 10000, hero.y);

    // Two shots in one tick: only the first lands.
    const z = state.entities.find(e => e.id === zid)!;
    let s = engine.update(state, [shoot("p1", z.x, z.y), shoot("p1", z.x, z.y)], 1);
    expect(s.entities.find(e => e.id === zid)!.hp).toBe(BAL.zombieHp - BAL.shootDamage);

    // A miss (aim far from any zombie) consumes the cooldown: the follow-up
    // on-target shot inside the window is ignored.
    s.cooldownUntil["p1"] = 0;
    s = engine.update(s, [shoot("p1", 1000, 1000)], 2);
    expect(s.shots[0].hitId).toBeNull();
    const z2 = s.entities.find(e => e.id === zid)!;
    const hpBefore = z2.hp;
    s = engine.update(s, [shoot("p1", z2.x, z2.y)], 3); // still cooling down
    expect(s.entities.find(e => e.id === zid)!.hp).toBe(hpBefore);
  });

  test("zombies bite on the cadence; a dead hero spectates and a team wipe FINISHES (2b)", () => {
    const { engine, state } = playingState();
    const hero = state.entities.find(e => e.kind === "HERO")!;
    rigZombie(state, hero.x + 1000, hero.y); // inside contact range
    hero.hp = BAL.zombieContactDamage; // one bite kills

    // Not a cadence tick: no bite.
    let s = engine.update(state, [], BAL.zombieAttackIntervalTicks + 1);
    expect(s.entities.find(e => e.kind === "HERO")!.hp).toBe(BAL.zombieContactDamage);

    // Cadence tick: bite lands, hero dies, solo team is wiped -> FINISHED.
    s = engine.update(s, [], BAL.zombieAttackIntervalTicks * 2);
    const dead = s.entities.find(e => e.kind === "HERO")!;
    expect(dead.state).toBe("DEAD");
    expect(dead.hp).toBe(0);
    expect(s.phase).toBe("FINISHED");
    // Spectators cannot act.
    expect(engine.validateInput({ playerId: "p1", username: "p1" }, move("p1", 1, 0), s)).toBe(false);
  });

  test("wave clears -> grace -> next wave is bigger and tougher (2b)", () => {
    const { engine, state } = playingState();
    // Pretend wave 1 finished: quota spawned, no zombies alive.
    state.spawnedThisWave = BAL.baseWaveCount;
    state.entities = state.entities.filter(e => e.kind !== "ZOMBIE");

    let s = engine.update(state, [], 100);
    expect(s.graceUntilTick).toBe(100 + BAL.waveGraceTicks);
    expect(s.wave).toBe(1);

    // During grace nothing spawns.
    s = engine.update(s, [], 120);
    expect(s.entities.some(e => e.kind === "ZOMBIE")).toBe(false);

    // Grace expiry: wave 2 begins, spawns resume on the cadence with buffed hp.
    s = engine.update(s, [], 100 + BAL.waveGraceTicks);
    expect(s.wave).toBe(2);
    expect(s.spawnedThisWave).toBe(0);
    s = engine.update(s, [], BAL.spawnIntervalTicks * 10); // a spawn-cadence tick
    const z = s.entities.find(e => e.kind === "ZOMBIE");
    expect(z).toBeDefined();
    expect(z!.hp).toBe(BAL.zombieHp + BAL.waveHpGrowth);
    // Wave-2 quota grew.
    expect(BAL.baseWaveCount + BAL.waveCountGrowth).toBeGreaterThan(BAL.baseWaveCount);
  });

  test("leaver's hero is removed by SYS_LEAVE", () => {
    const { engine, state } = playingState();
    const s = engine.update(state, [{ type: "SYS_LEAVE", playerId: "p1" } as SysInput], 1);
    expect(s.entities.filter(e => e.kind === "HERO").length).toBe(0);
    expect(s.seats.length).toBe(0);
  });
});

// Phase-2 (ROADMAP 2b) intentionally changed behavior vs the Phase-1 port: perimeter
// PRNG spawns, combat, waves, and new state fields — the golden was re-pinned in the
// same change (STANDARDS §7). The Phase-1 parity suite against the legacy engine had
// already served its purpose (see git history).

describe("golden master", () => {
  const script = {
    totalTicks: 300,
    inputsAt(tick: number) {
      if (tick === 0) return [join("p1"), start];
      const out: (ZombieClientInput | SysInput)[] = [];
      if (tick % 7 === 0) out.push(move("p1", 1, 0));
      if (tick % 11 === 0) out.push(move("p1", 0, 1));
      if (tick % 13 === 0) out.push(shoot("p1", 50000, 50000));
      return out;
    },
  };

  const PINNED_HASH = 1357490579; // re-pinned for the 2b behavior change (was 3729433285)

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
    expect(zombieServer.inputSchema.safeParse({ type: "SHOOT", targetX: 50000, targetY: 50000 }).success).toBe(true);
    expect(zombieServer.inputSchema.safeParse({ type: "SHOOT", targetX: 9e9, targetY: 0 }).success).toBe(false);
    expect(zombieServer.inputSchema.safeParse({ type: "TELEPORT", x: 1 }).success).toBe(false);
  });
});
