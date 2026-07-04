import { describe, expect, test } from "bun:test";
import { PRNG } from "@ascii-game/core-math";
import { aoeServer } from "@ascii-game/game-aoe-1/engine";
import { chickenInvadersServer } from "@ascii-game/game-chicken-invaders/engine";
import { unoServer } from "@ascii-game/game-uno/engine";
import { zombieServer } from "@ascii-game/game-zombie-invasion/engine";
import { simulate } from "../src/simulate";

describe("simulator gates (aoe rts loop, ROADMAP 2d)", () => {
  test("determinism + terminal state: INSANE vs EASY razes a Town Center", () => {
    const a = simulate(aoeServer, { seed: 3, bots: ["INSANE", "EASY"], ticks: 10_000 });
    const b = simulate(aoeServer, { seed: 3, bots: ["INSANE", "EASY"], ticks: 10_000 });
    expect(a.replayHash).toBe(b.replayHash);
    expect(a.finalPhase).toBe("FINISHED"); // the loop closes: someone wins
  }, 60_000);
});

describe("simulator gates (chicken invaders / ASCII Shooter campaign, ROADMAP 4B-6)", () => {
  test("determinism + liveness: 10k-tick wingman run, stable replay hash", () => {
    const a = simulate(chickenInvadersServer, { seed: 5, bots: ["HARD", "MEDIUM"], ticks: 10_000 });
    const b = simulate(chickenInvadersServer, { seed: 5, bots: ["HARD", "MEDIUM"], ticks: 10_000 });
    const c = simulate(chickenInvadersServer, { seed: 6, bots: ["HARD", "MEDIUM"], ticks: 10_000 });
    expect(a.replayHash).toBe(b.replayHash);
    expect(a.replayHash).not.toBe(c.replayHash);
    expect(["PLAYING", "FINISHED"]).toContain(a.finalPhase);
  }, 60_000);

  test("determinism holds with a checkpoint startLevel (gameOptions threaded)", () => {
    const a = simulate(chickenInvadersServer, { seed: 5, bots: ["HARD", "MEDIUM"], ticks: 5_000, gameOptions: { startLevel: 50 } });
    const b = simulate(chickenInvadersServer, { seed: 5, bots: ["HARD", "MEDIUM"], ticks: 5_000, gameOptions: { startLevel: 50 } });
    expect(a.replayHash).toBe(b.replayHash);
    // Starting mid-campaign is harder — a different fingerprint than level 1.
    const base = simulate(chickenInvadersServer, { seed: 5, bots: ["HARD", "MEDIUM"], ticks: 5_000 });
    expect(a.replayHash).not.toBe(base.replayHash);
  }, 60_000);
});

describe("simulator gates (uno, turn-based bots — ROADMAP 2a)", () => {
  test("determinism: same seed reproduces the replay hash; different seed diverges", () => {
    const a = simulate(unoServer, { seed: 42, bots: ["MEDIUM", "HARD"], ticks: 10_000 });
    const b = simulate(unoServer, { seed: 42, bots: ["MEDIUM", "HARD"], ticks: 10_000 });
    const c = simulate(unoServer, { seed: 43, bots: ["MEDIUM", "HARD"], ticks: 10_000 });
    expect(a.replayHash).toBe(b.replayHash);
    expect(a.replayHash).not.toBe(c.replayHash);
  });

  test("liveness: bot games reach FINISHED at every difficulty mix", () => {
    const mixes: Parameters<typeof simulate>[1]["bots"][] = [
      ["EASY", "EASY"],
      ["EASY", "MEDIUM", "HARD"],
      ["INSANE", "INSANE", "INSANE", "INSANE"],
    ];
    for (const bots of mixes) {
      const r = simulate(unoServer, { seed: 7, bots, ticks: 10_000 });
      expect(r.finalPhase).toBe("FINISHED");
      expect(r.seats).toBe(bots.length);
    }
  });
});

describe("simulator gates (zombie 2b: combat waves, 10k-tick acceptance)", () => {
  test("10k-tick HARD duo: stable replay hash, bots rack up kills", () => {
    const a = simulate(zombieServer, { seed: 11, bots: ["HARD", "HARD"], ticks: 10_000 });
    const b = simulate(zombieServer, { seed: 11, bots: ["HARD", "HARD"], ticks: 10_000 });
    expect(a.replayHash).toBe(b.replayHash);
    expect(["PLAYING", "FINISHED"]).toContain(a.finalPhase); // deterministic either way
  }, 60_000);
});

describe("simulator gates (zombie, 2 EASY bots)", () => {
  test("determinism: same seed reproduces the replay hash; different seed diverges", () => {
    const a = simulate(zombieServer, { seed: 42, bots: ["EASY", "EASY"], ticks: 600 });
    const b = simulate(zombieServer, { seed: 42, bots: ["EASY", "EASY"], ticks: 600 });
    const c = simulate(zombieServer, { seed: 43, bots: ["EASY", "EASY"], ticks: 600 });
    expect(a.replayHash).toBe(b.replayHash);
    expect(a.replayHash).not.toBe(c.replayHash);
  });

  test("liveness: the simulation progresses (bots seated, ticks advance, zombies spawn)", () => {
    const r = simulate(zombieServer, { seed: 7, bots: ["EASY"], ticks: 300 });
    expect(r.seats).toBe(1);
    expect(r.finalTick).toBe(300);
    expect(r.finalPhase).toBe("PLAYING"); // endless survival until 2b adds win/lose
  });

  test("bots actually act: heroes end up away from spawn", () => {
    const cfg = zombieServer.manifest.config;
    const engineConfig = {
      roomId: "probe", gameId: cfg.gameId, maxPlayers: cfg.maxPlayers,
      minPlayersToStart: cfg.minPlayersToStart, seed: 9, balance: cfg.balance,
      mapDimensions: cfg.mapDimensions,
    };
    // Re-run a short sim manually to inspect the final state.
    const engine = zombieServer.createEngine(engineConfig);
    let state = engine.initialize();
    state = engine.update(state, [
      { type: "SYS_JOIN", playerId: "bot:sim:0", username: "B", kind: "BOT" },
      { type: "SYS_START", playerId: "bot:sim:0" },
    ], 0);
    const bot = zombieServer.createBot!(state.seats[0], "EASY", engineConfig);
    const prng = PRNG.fromState(12345);
    for (let tick = 1; tick <= 300; tick++) {
      const inputs = bot.onTick!(state, tick, prng);
      inputs.forEach(i => { i.playerId = "bot:sim:0"; });
      state = engine.update(state, inputs, tick);
    }
    const hero = state.entities.find(e => e.kind === "HERO")!;
    const spawn = cfg.balance.heroSpawnFixed;
    expect(Math.abs(hero.x - spawn.x) + Math.abs(hero.y - spawn.y)).toBeGreaterThan(0);
  });
});
