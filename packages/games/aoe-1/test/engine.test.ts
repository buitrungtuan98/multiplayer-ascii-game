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

  test("GATHER: a villager walks to the tree and chops wood into the stockpile (2d)", () => {
    const { engine, state } = playingState();
    const villager = state.entities.find(e => e.ownerId === "p1" && e.kind === "VILLAGER")!;
    const tree = state.entities.find(e => e.kind === "TREE")!;
    const woodBefore = state.resources["p1"].wood;
    const treeWoodBefore = tree.hp;

    let s = engine.update(state, [
      { type: "GATHER", playerId: "p1", entityId: villager.id, resourceId: tree.id },
    ], 1);
    // Walk + chop long enough for several gather cadences.
    for (let tick = 2; tick <= 600 && s.resources["p1"].wood === woodBefore; tick++) {
      s = engine.update(s, [], tick);
    }
    expect(s.resources["p1"].wood).toBeGreaterThan(woodBefore);
    const chopped = s.entities.find(e => e.id === tree.id);
    if (chopped) expect(chopped.hp).toBeLessThan(treeWoodBefore);

    // Chop it to a stump: the tree disappears, all wood banked.
    for (let tick = 601; tick <= 2000 && s.entities.some(e => e.id === tree.id); tick++) {
      s = engine.update(s, [], tick);
    }
    expect(s.entities.some(e => e.id === tree.id)).toBe(false);
    expect(s.resources["p1"].wood).toBe(woodBefore + treeWoodBefore);
  });

  test("TRAIN: costs are charged, the unit pops at the TC after build ticks (2d)", () => {
    const { engine, state } = playingState();
    const bal = CONFIG.balance;
    let s = engine.update(state, [{ type: "TRAIN", playerId: "p1", unit: "CLUBMAN" }], 1);
    expect(s.resources["p1"]).toEqual({
      wood: bal.startWood - bal.clubmanCostWood,
      food: bal.startFood - bal.clubmanCostFood,
    });
    expect(s.production["p1"]).toEqual({ unit: "CLUBMAN", readyAtTick: 1 + bal.clubmanBuildTicks });

    // A second TRAIN while the slot is busy is a no-op (no double charge).
    s = engine.update(s, [{ type: "TRAIN", playerId: "p1", unit: "VILLAGER" }], 2);
    expect(s.resources["p1"].food).toBe(bal.startFood - bal.clubmanCostFood);

    s = engine.update(s, [], 1 + bal.clubmanBuildTicks);
    expect(s.production["p1"]).toBeNull();
    expect(s.entities.filter(e => e.ownerId === "p1" && e.kind === "CLUBMAN").length).toBe(1);
  });

  test("ATTACK_ENTITY: chase, strike on the cadence, kill; TC falls ⇒ elimination + win (2d)", () => {
    const engine = new AoeEngine(CONFIG);
    let state = engine.initialize();
    state = engine.update(state, [join("p1"), join("p2"), start], 0);
    const bal = CONFIG.balance;

    // p1's clubman (rigged) attacks p2's villager, then razes the TC.
    const tc1 = state.entities.find(e => e.ownerId === "p1" && e.kind === "TOWN_CENTER")!;
    state.entities.push({
      id: "c_rig_p1", kind: "CLUBMAN", ownerId: "p1",
      x: tc1.x, y: tc1.y, hp: bal.clubmanHp, state: "IDLE",
    });
    const victim = state.entities.find(e => e.ownerId === "p2" && e.kind === "VILLAGER")!;
    let s = engine.update(state, [
      { type: "ATTACK_ENTITY", playerId: "p1", entityId: "c_rig_p1", targetId: victim.id },
    ], 1);
    for (let tick = 2; tick <= 900 && s.entities.some(e => e.id === victim.id); tick++) {
      s = engine.update(s, [], tick);
    }
    expect(s.entities.some(e => e.id === victim.id)).toBe(false); // chased down and killed

    // Raze the Town Center: p2 is eliminated, p1 wins, phase FINISHED.
    const tc2 = s.entities.find(e => e.ownerId === "p2" && e.kind === "TOWN_CENTER")!;
    tc2.hp = bal.clubmanDamage; // one strike fells it
    s = engine.update(s, [
      { type: "ATTACK_ENTITY", playerId: "p1", entityId: "c_rig_p1", targetId: tc2.id },
    ], 901);
    for (let tick = 902; tick <= 1800 && s.winnerId === null; tick++) {
      s = engine.update(s, [], tick);
    }
    expect(s.eliminated).toEqual(["p2"]);
    expect(s.entities.filter(e => e.ownerId === "p2").length).toBe(0);
    expect(s.winnerId).toBe("p1");
    expect(s.phase).toBe("FINISHED");
    // Spectators cannot act.
    expect(engine.validateInput({ playerId: "p2", username: "" },
      { type: "TRAIN", playerId: "p2", unit: "VILLAGER" }, s)).toBe(false);
  });
});

// Phase-2 (ROADMAP 2d) intentionally changed behavior vs the Phase-1 port: gathering,
// training, combat, and elimination landed; tree hp now carries treeWood — the golden
// was re-pinned in the same change (STANDARDS §7).

describe("golden master", () => {
  const script = {
    totalTicks: 300,
    inputsAt(tick: number): (AoeClientInput | SysInput)[] {
      if (tick === 0) return [join("p1"), start];
      if (tick === 1) return [move("p1", "v_p1_0", FixedPoint.fromFloat(10), FixedPoint.fromFloat(12))];
      if (tick === 2) return [{ type: "GATHER", playerId: "p1", entityId: "v_p1_1", resourceId: "tree_0" }];
      if (tick === 3) return [{ type: "TRAIN", playerId: "p1", unit: "CLUBMAN" }];
      return [];
    },
  };

  const PINNED_HASH = 3507275035; // re-pinned for the 2d behavior change (was 3180275421)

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
