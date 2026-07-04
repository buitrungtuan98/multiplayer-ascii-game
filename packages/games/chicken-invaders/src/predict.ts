// Client-side movement prediction (ROADMAP 4B+). Mirrors the engine's per-tick ship
// step (engine.ts reduce §1.5) generalized to fractional ticks, so the local ship can
// be advanced against the wall clock between server STATE frames for 0-latency input.
// CLIENT-ONLY — the server engine stays authoritative; this never touches game state.
// Bit-identical to the engine at dtTicks === 1 (unit-tested), so a prediction driven by
// the same intent reconciles to ~zero error and never fights the server.

/**
 * Advance a predicted ship x by `dtTicks` engine ticks of the player's movement intent.
 * `heldDir` (−1|0|1) takes precedence — matching the engine's intake, where MOVE_DIR
 * clears the pointer target; otherwise step toward `moveTargetX` (−1 = none), snapping
 * when within one step. The result is clamped to [0, mapX] and rounded to an integer so
 * it stays in the engine's fixed-point space.
 */
export function advancePredicted(
  x: number,
  heldDir: -1 | 0 | 1,
  moveTargetX: number,
  dtTicks: number,
  speedFixed: number,
  mapX: number,
): number {
  const step = speedFixed * dtTicks;
  let nx = x;
  if (heldDir !== 0) {
    nx = x + heldDir * step;
  } else if (moveTargetX >= 0) {
    const d = moveTargetX - x;
    nx = Math.abs(d) <= step ? moveTargetX : x + (d > 0 ? step : -step);
  }
  if (nx < 0) nx = 0;
  if (nx > mapX) nx = mapX;
  return Math.round(nx);
}
