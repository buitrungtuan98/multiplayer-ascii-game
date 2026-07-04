import { describe, expect, test } from "bun:test";
import { deriveChallengeSeed, validateChallenge, validateDifficulty, validateStartLevel } from "../src/validation";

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

describe("validateDifficulty (ROADMAP 4B+)", () => {
  test("absent / NORMAL are valid and store nothing (engine default path)", () => {
    expect(validateDifficulty(undefined, true)).toEqual({ ok: true, difficulty: null });
    expect(validateDifficulty({}, true)).toEqual({ ok: true, difficulty: null });
    expect(validateDifficulty({ difficulty: "NORMAL" }, true)).toEqual({ ok: true, difficulty: null });
  });

  test("EASY / HARD are stored when the game supports difficulty", () => {
    expect(validateDifficulty({ difficulty: "EASY" }, true)).toEqual({ ok: true, difficulty: "EASY" });
    expect(validateDifficulty({ difficulty: "HARD" }, true)).toEqual({ ok: true, difficulty: "HARD" });
  });

  test("a preset on a game without the capability is rejected", () => {
    expect(validateDifficulty({ difficulty: "HARD" }, false).ok).toBe(false);
    expect(validateDifficulty({ difficulty: "HARD" }, undefined).ok).toBe(false);
    // ...but NORMAL/absent is fine even without support (nothing to store).
    expect(validateDifficulty({ difficulty: "NORMAL" }, false)).toEqual({ ok: true, difficulty: null });
  });

  test("unknown values survive `as` casts on the wire and are rejected", () => {
    expect(validateDifficulty({ difficulty: "INSANE" as never }, true).ok).toBe(false);
    expect(validateDifficulty({ difficulty: "" as never }, true).ok).toBe(false);
  });
});

describe("validateChallenge (ROADMAP 4B++)", () => {
  test("absent is a normal room; DAILY/WEEKLY accepted when supported", () => {
    expect(validateChallenge(undefined, true)).toEqual({ ok: true, challenge: null });
    expect(validateChallenge({ challenge: "DAILY" }, true)).toEqual({ ok: true, challenge: "DAILY" });
    expect(validateChallenge({ challenge: "WEEKLY" }, true)).toEqual({ ok: true, challenge: "WEEKLY" });
  });

  test("unknown values and unsupported games are rejected", () => {
    expect(validateChallenge({ challenge: "MONTHLY" as never }, true).ok).toBe(false);
    expect(validateChallenge({ challenge: "DAILY" }, false).ok).toBe(false);
    expect(validateChallenge({ challenge: "DAILY" }, undefined).ok).toBe(false);
  });
});

describe("deriveChallengeSeed (ROADMAP 4B++)", () => {
  test("daily seed is shared across a VN day and changes the next day", () => {
    const morning = new Date("2026-07-04T02:00:00Z"); // VN 09:00 Jul 4
    const evening = new Date("2026-07-04T15:00:00Z"); // VN 22:00 Jul 4 (same VN day)
    const nextDay = new Date("2026-07-05T02:00:00Z"); // VN 09:00 Jul 5
    expect(deriveChallengeSeed("DAILY", morning)).toBe(deriveChallengeSeed("DAILY", evening));
    expect(deriveChallengeSeed("DAILY", morning)).not.toBe(deriveChallengeSeed("DAILY", nextDay));
  });

  test("weekly seed is shared across an ISO week; daily ≠ weekly; in range", () => {
    const wed = new Date("2026-07-01T05:00:00Z"); // VN Jul 1 (mid ISO week)
    const thu = new Date("2026-07-02T05:00:00Z"); // VN Jul 2 (same ISO week)
    expect(deriveChallengeSeed("WEEKLY", wed)).toBe(deriveChallengeSeed("WEEKLY", thu));
    const daily = deriveChallengeSeed("DAILY", wed);
    expect(deriveChallengeSeed("WEEKLY", wed)).not.toBe(daily);
    expect(daily).toBeGreaterThanOrEqual(1);
    expect(daily).toBeLessThanOrEqual(2147483646);
  });
});
