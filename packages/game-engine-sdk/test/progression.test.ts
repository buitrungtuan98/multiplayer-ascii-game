import { describe, expect, test } from "bun:test";
import { cappedLinear, crossedPeriod, mulPermille, polyPermille, scaledPhase } from "../src/progression";

describe("progression curves (ROADMAP 4B-6)", () => {
  test("polyPermille matches the product HP formula 1000 + 150ΔL + 2ΔL²", () => {
    // Hand-computed table from the plan.
    expect(polyPermille(1, 150, 2)).toBe(1000);
    expect(polyPermille(5, 150, 2)).toBe(1632);
    expect(polyPermille(10, 150, 2)).toBe(2512);
    expect(polyPermille(50, 150, 2)).toBe(13152);
    expect(polyPermille(100, 150, 2)).toBe(35452);
  });

  test("cappedLinear matches speed curve min(1000 + 30ΔL, 2500)", () => {
    expect(cappedLinear(1, 30, 2500)).toBe(1000);
    expect(cappedLinear(50, 30, 2500)).toBe(2470);
    expect(cappedLinear(51, 30, 2500)).toBe(2500); // cap binds at L51
    expect(cappedLinear(100, 30, 2500)).toBe(2500);
  });

  test("mulPermille floors", () => {
    expect(mulPermille(2000, 1632)).toBe(3264);
    expect(mulPermille(1000, 1)).toBe(1);
    expect(mulPermille(999, 500)).toBe(499); // floor(499.5)
  });

  test("scaledPhase is identity at 1000‰ and speeds up above", () => {
    expect(scaledPhase(240, 1000)).toBe(240);
    expect(scaledPhase(240, 2500)).toBe(600);
    expect(scaledPhase(0, 2500)).toBe(0);
  });

  test("crossedPeriod detects boundary crossings even when the clock steps by >1", () => {
    // At 2500‰ the clock jumps 2–3 per tick, so a naive %period test misses some.
    let crossings = 0;
    for (let t = 1; t <= 100; t++) if (crossedPeriod(t, 2500, 10)) crossings++;
    // scaledPhase(100, 2500) = 250 → 25 full periods of 10.
    expect(crossings).toBe(25);
    // Identity speed: one crossing per exact multiple.
    expect(crossedPeriod(10, 1000, 10)).toBe(true);
    expect(crossedPeriod(11, 1000, 10)).toBe(false);
    expect(crossedPeriod(0, 1000, 10)).toBe(false);
  });
});
