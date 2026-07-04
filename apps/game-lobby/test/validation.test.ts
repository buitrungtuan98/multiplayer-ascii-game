import { describe, expect, test } from "bun:test";
import { validateStartLevel } from "../src/validation";

describe("validateStartLevel (ROADMAP 4B-1)", () => {
  test("absent options are valid and store nothing", () => {
    expect(validateStartLevel(undefined, 100, 50)).toEqual({ ok: true, startLevel: null });
    expect(validateStartLevel({}, 100, 50)).toEqual({ ok: true, startLevel: null });
  });

  test("startLevel without the checkpoint capability is rejected", () => {
    expect(validateStartLevel({ startLevel: 2 }, undefined, 50).ok).toBe(false);
  });

  test("non-integers and out-of-cap values are rejected, not clamped", () => {
    for (const bad of [0, -1, 1.5, NaN, 101]) {
      const r = validateStartLevel({ startLevel: bad }, 100, 100);
      expect(r.ok).toBe(false);
    }
    // strings survive `as` casts on the wire — the runtime check must catch them
    const r = validateStartLevel({ startLevel: "7" as unknown as number }, 100, 100);
    expect(r.ok).toBe(false);
  });

  test("levels above the player's unlocked checkpoint are rejected", () => {
    expect(validateStartLevel({ startLevel: 8 }, 100, 7).ok).toBe(false);
    expect(validateStartLevel({ startLevel: 7 }, 100, 7)).toEqual({ ok: true, startLevel: 7 });
  });

  test("level 1 is valid but stores nothing (default path stays byte-identical)", () => {
    expect(validateStartLevel({ startLevel: 1 }, 100, 1)).toEqual({ ok: true, startLevel: null });
  });
});
