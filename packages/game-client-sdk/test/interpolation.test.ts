import { describe, expect, test } from "bun:test";
import type { Entity } from "@ascii-game/shared-types";
import { Camera, InterpolationBuffer, interpolateEntity } from "../src/index";
import { Vector2 } from "@ascii-game/core-math";

describe("InterpolationBuffer", () => {
  test("samples lerp toward the newest state on the tick interval", () => {
    let now = 0;
    const buf = new InterpolationBuffer<{ x: number }>(10, () => now); // 100 ms interval
    buf.push({ x: 0 });
    now = 100;
    buf.push({ x: 1000 });
    now = 150; // halfway through the 100 ms interval
    const s = buf.sample()!;
    expect(s.prev.x).toBe(0);
    expect(s.target.x).toBe(1000);
    expect(s.tLerp).toBe(500);
    now = 500;
    expect(buf.sample()!.tLerp).toBe(1000); // clamped
  });

  test("turn-based (0 Hz) never interpolates", () => {
    const buf = new InterpolationBuffer<{ x: number }>(0, () => 0);
    buf.push({ x: 5 });
    const s = buf.sample()!;
    expect(s.tLerp).toBe(1000);
    expect(s.prev).toBe(s.target);
  });
});

describe("interpolateEntity", () => {
  const target: Entity = { id: "a", kind: "K", ownerId: null, x: 2000, y: 0, hp: 1, state: "IDLE" };
  test("lerps against the previous snapshot by id", () => {
    const prev: Entity[] = [{ ...target, x: 1000 }];
    expect(interpolateEntity(prev, target, 500).x).toBe(1500);
  });
  test("newly spawned entities snap to target", () => {
    expect(interpolateEntity([], target, 500).x).toBe(2000);
  });
});

describe("Camera", () => {
  test("TOPDOWN maps fixed-point to pixels and back", () => {
    const cam = new Camera("TOPDOWN", 40, 20, 6);
    const out = new Vector2();
    cam.toScreen(10_000, 5_000, out); // 10.0, 5.0 units
    expect(out.x).toBe(100);
    expect(out.y).toBe(50);
    cam.toGrid(100, 50, out);
    expect(out.x).toBe(10_000);
    expect(out.y).toBe(5_000);
  });
});
