// Pure request-validation helpers, split from index.ts (which starts the server
// on import) so they are unit-testable (STANDARDS §7).

import type { GameRoomOptions } from "@ascii-game/shared-types";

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
