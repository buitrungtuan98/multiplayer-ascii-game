import { describe, expect, test } from "bun:test";
import {
  KIND, bossCooldown, bossSegments, eggRateMicro, hpMult, kindCounts, levelBaseHp,
  levelMode, rateMult, slotKind, speedMult,
} from "../src/campaign";
import { manifest } from "../src/manifest";

const BAL = manifest.config.balance;

describe("campaign curves (ROADMAP 4B-6 — exact product formulas)", () => {
  test("hp multiplier table 1 + 0.15ΔL + 0.002ΔL²", () => {
    expect(hpMult(1, BAL)).toBe(1000);
    expect(hpMult(5, BAL)).toBe(1632);
    expect(hpMult(10, BAL)).toBe(2512);
    expect(hpMult(50, BAL)).toBe(13152);
    expect(hpMult(100, BAL)).toBe(35452);
  });

  test("speed multiplier caps at ×2.5 from level 51", () => {
    expect(speedMult(1, BAL)).toBe(1000);
    expect(speedMult(50, BAL)).toBe(2470);
    expect(speedMult(51, BAL)).toBe(2500);
    expect(speedMult(100, BAL)).toBe(2500);
  });

  test("fire-rate multiplier 1 + 0.02ΔL; boss cooldown floors at 0.5 s (30 ticks at 60Hz)", () => {
    expect(rateMult(1, BAL)).toBe(1000);
    expect(rateMult(100, BAL)).toBe(2980);
    expect(bossCooldown(1, BAL.mainBossFireBaseTicks, BAL)).toBe(90);
    expect(bossCooldown(50, BAL.mainBossFireBaseTicks, BAL)).toBe(45);
    expect(bossCooldown(100, BAL.mainBossFireBaseTicks, BAL)).toBe(30); // floor binds
  });

  test("egg micro-rate scales with level and is capped", () => {
    expect(eggRateMicro(1, KIND.GRUNT, BAL)).toBe(1500);
    expect(eggRateMicro(100, KIND.GRUNT, BAL)).toBeGreaterThan(eggRateMicro(1, KIND.GRUNT, BAL));
    expect(eggRateMicro(100, KIND.GRUNT, BAL)).toBeLessThanOrEqual(BAL.eggRateMicroCap);
    // SWARM fires more often than a TANK.
    expect(eggRateMicro(10, KIND.SWARM, BAL)).toBeGreaterThan(eggRateMicro(10, KIND.TANK, BAL));
  });
});

describe("level → mode (÷10 main, ÷5 mini, breather after each main boss)", () => {
  test("mode precedence across the first 22 levels", () => {
    const modes = Array.from({ length: 22 }, (_, i) => levelMode(i + 1, BAL));
    expect(modes[4]).toBe("MINI_BOSS");   // 5
    expect(modes[9]).toBe("MAIN_BOSS");   // 10
    expect(modes[10]).toBe("BONUS_METEOR"); // 11
    expect(modes[14]).toBe("MINI_BOSS");  // 15
    expect(modes[19]).toBe("MAIN_BOSS");  // 20
    expect(modes[20]).toBe("BONUS_GIFT"); // 21 (alternates)
    expect(modes[0]).toBe("FORMATION");   // 1
    expect(modes[99 % 22]).toBeDefined();
    expect(levelMode(100, BAL)).toBe("MAIN_BOSS"); // final boss
  });
});

describe("enemy composition (procedural, PRNG-free)", () => {
  test("level 1 is all grunts; kinds ramp in at their intro levels", () => {
    const c1 = kindCounts(1, BAL);
    expect(c1.swarm + c1.tank + c1.diver + c1.shooter + c1.phantom).toBe(0);
    expect(c1.grunt).toBe(BAL.formationRows * BAL.formationCols);
    expect(kindCounts(4, BAL).tank).toBe(1);      // tank intro 4
    expect(kindCounts(7, BAL).diver).toBe(1);     // diver intro 7
    expect(kindCounts(13, BAL).shooter).toBe(1);  // shooter intro 13
    expect(kindCounts(21, BAL).phantom).toBe(1);  // phantom intro 21
  });

  test("every grid slot gets a valid kind at all levels (placement is total & bounded)", () => {
    for (const L of [1, 25, 50, 75, 100]) {
      let placed = 0;
      for (let row = 0; row < BAL.formationRows; row++) {
        for (let col = 0; col < BAL.formationCols; col++) {
          const k = slotKind(L, row, col, BAL);
          expect(k).toBeGreaterThanOrEqual(0);
          expect(k).toBeLessThan(BAL.enemyKinds.length);
          placed++;
        }
      }
      expect(placed).toBe(BAL.formationRows * BAL.formationCols);
    }
  });

  test("slotKind is deterministic and places tanks on the top row", () => {
    const a = slotKind(50, 0, 3, BAL);
    const b = slotKind(50, 0, 3, BAL);
    expect(a).toBe(b);
    expect(slotKind(50, 0, 3, BAL)).toBe(KIND.TANK); // center column, top row, level 50
  });

  test("levelBaseHp grows with level", () => {
    expect(levelBaseHp(1, BAL)).toBe(BAL.chickenBaseHp);
    expect(levelBaseHp(100, BAL)).toBeGreaterThan(levelBaseHp(1, BAL) * 30);
  });
});

describe("segmented boss (Space-Invaders erosion + moving weak point)", () => {
  const total = BAL.bossSegCols * BAL.bossSegRows;

  test("full hp = whole body intact; low hp erodes but never fully", () => {
    const full = bossSegments(1000, 12345, BAL);
    expect(full.alive.every(Boolean)).toBe(true);
    const low = bossSegments(1, 12345, BAL);
    const aliveCount = low.alive.filter(Boolean).length;
    expect(aliveCount).toBeLessThan(total);           // eroded
    expect(aliveCount).toBeGreaterThanOrEqual(total - Math.floor(total * BAL.bossErosionPermille / 1000));
  });

  test("erosion order is stable per seed and monotonic as hp drops", () => {
    const hi = bossSegments(800, 999, BAL).alive;
    const lo = bossSegments(300, 999, BAL).alive;
    // Every segment dead at high hp stays dead at lower hp (monotonic destruction).
    for (let i = 0; i < total; i++) if (!hi[i]) expect(lo[i]).toBe(false);
  });

  test("weak point is a live segment and moves across hp buckets", () => {
    const seeds = 424242;
    const weakByBucket = new Set<number>();
    for (const hp of [1000, 900, 750, 500, 250, 100]) {
      const s = bossSegments(hp, seeds, BAL);
      if (s.weakIndex >= 0) {
        expect(s.alive[s.weakIndex]).toBe(true);
        weakByBucket.add(s.weakIndex);
      }
    }
    expect(weakByBucket.size).toBeGreaterThan(1); // it actually moves
  });
});
