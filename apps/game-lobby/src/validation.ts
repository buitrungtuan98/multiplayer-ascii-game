// Pure request-validation helpers, split from index.ts (which starts the server
// on import) so they are unit-testable (STANDARDS §7).

import type { GameDifficulty, GameRoomOptions } from "@ascii-game/shared-types";

/** startLevel gate (ROADMAP 4B-1): reject — never clamp — anything outside
 *  1..min(manifest cap, the level this player name actually unlocked). A client
 *  sending out-of-range values is buggy or hostile; hiding that helps nobody.
 *  `startLevel: null` means "valid, but nothing to store" (absent or 1). */
export function validateStartLevel(
  options: GameRoomOptions | undefined,
  checkpointCap: number | undefined,
  unlockedLevel: number,
): { ok: true; startLevel: number | null } | { ok: false; error: string } {
  const sl = options?.startLevel;
  if (sl === undefined) return { ok: true, startLevel: null };
  if (!checkpointCap) return { ok: false, error: "startLevel not supported for this game" };
  if (typeof sl !== "number" || !Number.isInteger(sl) || sl < 1 || sl > checkpointCap) {
    return { ok: false, error: "Invalid startLevel" };
  }
  if (sl > Math.max(1, unlockedLevel)) return { ok: false, error: "startLevel not unlocked" };
  return { ok: true, startLevel: sl > 1 ? sl : null };
}

/** difficulty gate (ROADMAP 4B+): reject unknown values and any preset on a game
 *  that doesn't declare `supportsDifficulty`. NORMAL is the engine default, so it
 *  (like an absent value) yields `difficulty: null` — valid, nothing to store. */
export function validateDifficulty(
  options: GameRoomOptions | undefined,
  supported: boolean | undefined,
): { ok: true; difficulty: Exclude<GameDifficulty, "NORMAL"> | null } | { ok: false; error: string } {
  const d = options?.difficulty;
  if (d === undefined || d === "NORMAL") return { ok: true, difficulty: null };
  if (d !== "EASY" && d !== "HARD") return { ok: false, error: "Invalid difficulty" };
  if (!supported) return { ok: false, error: "difficulty not supported for this game" };
  return { ok: true, difficulty: d };
}
