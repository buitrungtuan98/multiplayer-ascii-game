import { describe, expect, test } from "bun:test";
import { advancePredicted } from "../src/predict";

// Client prediction must mirror the engine's ship step so it reconciles to ~zero
// error. These pin the parity at dtTicks === 1 (the engine's per-tick behavior) and
// the fractional-tick generalization used between server frames.
const SPEED = 1500; // balance.shipSpeedFixed
const MAP = 80000;  // mapDimensions.x

describe("advancePredicted — client prediction mirrors the engine ship step", () => {
  test("held dir: one full tick equals the engine's shipSpeed step", () => {
    expect(advancePredicted(10000, 1, -1, 1, SPEED, MAP)).toBe(11500);
    expect(advancePredicted(10000, -1, -1, 1, SPEED, MAP)).toBe(8500);
    expect(advancePredicted(10000, 0, -1, 1, SPEED, MAP)).toBe(10000); // no intent
  });

  test("held dir clamps to [0, mapX] exactly as the engine does", () => {
    expect(advancePredicted(500, -1, -1, 1, SPEED, MAP)).toBe(0);
    expect(advancePredicted(MAP - 500, 1, -1, 1, SPEED, MAP)).toBe(MAP);
  });

  test("fractional ticks advance proportionally (wall-clock between frames)", () => {
    expect(advancePredicted(10000, 1, -1, 0.5, SPEED, MAP)).toBe(10750);
    expect(advancePredicted(10000, 1, -1, 2, SPEED, MAP)).toBe(13000);
  });

  test("moveTargetX steps toward the target and snaps within one step", () => {
    expect(advancePredicted(10000, 0, 20000, 1, SPEED, MAP)).toBe(11500); // step right
    expect(advancePredicted(10000, 0, 5000, 1, SPEED, MAP)).toBe(8500);   // step left
    expect(advancePredicted(10000, 0, 10800, 1, SPEED, MAP)).toBe(10800); // within a step -> snap
  });

  test("heldDir takes precedence over moveTargetX (matches engine intake order)", () => {
    expect(advancePredicted(10000, 1, 5000, 1, SPEED, MAP)).toBe(11500);
  });

  test("idle with no intent returns x unchanged over any dt", () => {
    expect(advancePredicted(12345, 0, -1, 3, SPEED, MAP)).toBe(12345);
  });
});
