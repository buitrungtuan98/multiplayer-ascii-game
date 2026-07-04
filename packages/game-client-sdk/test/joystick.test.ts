import { describe, expect, test } from "bun:test";
import { JoystickQuantizer } from "../src/joystick";

describe("JoystickQuantizer — horizontal (ROADMAP 4B-3 hysteresis table)", () => {
  test("dead zone, engage at >300, release below 180, direct sign flip", () => {
    const q = new JoystickQuantizer({ mode: "horizontal" });
    expect(q.feed(299, 0)).toBeNull();                 // inside dead zone
    expect(q.feed(301, 0)).toEqual({ x: 1, y: 0 });    // engage +
    expect(q.feed(280, 0)).toBeNull();                 // held: above release, no change
    expect(q.feed(181, 0)).toBeNull();                 // still held at release edge
    expect(q.feed(179, 0)).toEqual({ x: 0, y: 0 });    // released
    expect(q.feed(-301, 0)).toEqual({ x: -1, y: 0 });  // engage −
    expect(q.feed(301, 0)).toEqual({ x: 1, y: 0 });    // direct flip at ∓engage
  });

  test("y is ignored in horizontal mode", () => {
    const q = new JoystickQuantizer({ mode: "horizontal" });
    expect(q.feed(500, 900)).toEqual({ x: 1, y: 0 });
  });

  test("reset returns the change-to-neutral once", () => {
    const q = new JoystickQuantizer({ mode: "horizontal" });
    q.feed(500, 0);
    expect(q.reset()).toEqual({ x: 0, y: 0 });
    expect(q.reset()).toBeNull(); // already neutral
  });
});

describe("JoystickQuantizer — octant", () => {
  test("radial engage/release with 8-way sectors", () => {
    const q = new JoystickQuantizer({ mode: "octant" });
    expect(q.feed(200, 200)).toBeNull();                       // r≈283 < 300
    expect(q.feed(400, 0)).toEqual({ x: 1000, y: 0 });         // E
    expect(q.feed(300, 300)).toEqual({ x: 1000, y: 1000 });    // SE (r≈424)
    expect(q.feed(0, -400)).toEqual({ x: 0, y: -1000 });       // N (screen up)
    expect(q.feed(50, -100)).toEqual({ x: 0, y: 0 });          // r≈112 < 180 → neutral
  });

  test("sector hysteresis: a nudge just over the boundary does not flip sectors", () => {
    const q = new JoystickQuantizer({ mode: "octant" });
    expect(q.feed(500, 0)).toEqual({ x: 1000, y: 0 });         // E (center 0°)
    // 25° off center: beyond the 22.5° boundary but inside the +10° hysteresis
    const rad = (25 * Math.PI) / 180;
    expect(q.feed(Math.round(500 * Math.cos(rad)), Math.round(500 * Math.sin(rad)))).toBeNull();
    // 40° off center: clearly out — flips to SE
    const rad2 = (40 * Math.PI) / 180;
    expect(q.feed(Math.round(500 * Math.cos(rad2)), Math.round(500 * Math.sin(rad2))))
      .toEqual({ x: 1000, y: 1000 });
  });
});

describe("JoystickQuantizer — analog", () => {
  test("100-permille steps, radial dead zone, clamped to ±1000", () => {
    const q = new JoystickQuantizer({ mode: "analog" });
    expect(q.feed(250, 0)).toBeNull();                          // r < engage
    expect(q.feed(340, 120)).toEqual({ x: 300, y: 100 });       // engaged, stepped
    expect(q.feed(320, 110)).toBeNull();                        // same steps → no event
    expect(q.feed(1400, -60)).toEqual({ x: 1000, y: -100 });    // clamped
    expect(q.feed(100, 50)).toEqual({ x: 0, y: 0 });            // r < release → neutral
  });
});
