import { describe, expect, test } from "bun:test";
import { FixedPoint, PRNG, FlowField, LerpMath, Vector2, FP_MULTIPLIER } from "../src/index";
import { FNV1a } from "../src/FNV1a";

describe("FixedPoint", () => {
  test("fromFloat/toFloat round-trip", () => {
    expect(FixedPoint.fromFloat(1)).toBe(1000);
    expect(FixedPoint.fromFloat(0.5)).toBe(500);
    expect(FixedPoint.fromFloat(-2.25)).toBe(-2250);
    expect(FixedPoint.toFloat(1500)).toBe(1.5);
  });

  test("mul in fixed-point space", () => {
    // 2.0 * 3.0 = 6.0
    expect(FixedPoint.mul(2000, 3000)).toBe(6000);
    // 0.5 * 0.5 = 0.25
    expect(FixedPoint.mul(500, 500)).toBe(250);
    // Math.floor semantics on negatives: -1.5 * 1.0 = -1.5
    expect(FixedPoint.mul(-1500, 1000)).toBe(-1500);
  });

  test("div in fixed-point space", () => {
    // 6.0 / 3.0 = 2.0
    expect(FixedPoint.div(6000, 3000)).toBe(2000);
    // 1.0 / 3.0 = 0.333 (floored at x1000 precision)
    expect(FixedPoint.div(1000, 3000)).toBe(333);
  });

  test("documented float-mediation limit (F-20): values stay exact well below 2^53", () => {
    const big = 120000 * FP_MULTIPLIER; // SC map extreme
    expect(FixedPoint.mul(big, 1000)).toBe(big);
  });
});

describe("PRNG", () => {
  test("same seed produces the same sequence (determinism gate)", () => {
    const a = new PRNG(42);
    const b = new PRNG(42);
    const seqA = Array.from({ length: 10 }, () => a.next());
    const seqB = Array.from({ length: 10 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  test("pinned first values for seed 42 (Lehmer 16807)", () => {
    const p = new PRNG(42);
    // Regenerating these pins is a deliberate act: it means the PRNG algorithm
    // changed, which invalidates every golden master.
    expect(p.next()).toBe(705894);
    expect(p.next()).toBe(1126542223);
  });

  test("rangeFixed stays within bounds", () => {
    const p = new PRNG(7);
    for (let i = 0; i < 1000; i++) {
      const v = p.rangeFixed(5, 10);
      expect(v).toBeGreaterThanOrEqual(5);
      expect(v).toBeLessThanOrEqual(10);
    }
  });

  test("non-positive seeds are normalized, not degenerate", () => {
    const p = new PRNG(0);
    expect(p.next()).not.toBe(0);
  });
});

describe("FNV1a", () => {
  const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

  test("known vectors (32-bit FNV-1a)", () => {
    expect(FNV1a.hash(enc(""))).toBe(0x811c9dc5);
    expect(FNV1a.hash(enc("a"))).toBe(0xe40c292c);
    expect(FNV1a.hash(enc("foobar"))).toBe(0xbf9cf968);
  });

  test("hash is stable across calls", () => {
    const buf = enc('{"tick":123}');
    expect(FNV1a.hash(buf)).toBe(FNV1a.hash(buf));
  });
});

describe("FlowField", () => {
  test("every cell's direction strictly reduces distance to the target", () => {
    const field = new FlowField(5, 5);
    field.generate(2, 2);
    const out = new Vector2();
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        if (x === 2 && y === 2) continue;
        field.getDirectionVector(x, y, out);
        const stepX = x + Math.sign(out.x);
        const stepY = y + Math.sign(out.y);
        const before = Math.max(Math.abs(x - 2), Math.abs(y - 2));
        const after = Math.max(Math.abs(stepX - 2), Math.abs(stepY - 2));
        expect(after).toBeLessThan(before);
      }
    }
  });

  test("impassable cells (cost 255) get no direction", () => {
    const field = new FlowField(5, 5);
    field.costField[4][4] = 255;
    field.generate(2, 2);
    const out = new Vector2();
    field.getDirectionVector(4, 4, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
  });

  test("out-of-bounds queries are safe zeros", () => {
    const field = new FlowField(5, 5);
    field.generate(2, 2);
    const out = new Vector2(9, 9);
    field.getDirectionVector(-1, 99, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
  });
});

describe("LerpMath", () => {
  test("t=0 returns start, t=1000 returns end, t=500 midpoint", () => {
    expect(LerpMath.lerpFixed(0, 1000, 0)).toBe(0);
    expect(LerpMath.lerpFixed(0, 1000, 1000)).toBe(1000);
    expect(LerpMath.lerpFixed(0, 1000, 500)).toBe(500);
  });

  test("t is clamped to [0, 1000]", () => {
    expect(LerpMath.lerpFixed(0, 1000, -50)).toBe(0);
    expect(LerpMath.lerpFixed(0, 1000, 2000)).toBe(1000);
  });
});
