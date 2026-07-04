// Reusable difficulty-curve helpers (ROADMAP 4B-6). Pure integer / permille math
// so engines stay deterministic (STANDARDS §3) — no floats, no Math.random/sin.
// Zombie waves and AoE scaling can consume these directly.

/** Integer multiply by a permille factor: floor(a * perMille / 1000). */
export function mulPermille(a: number, perMille: number): number {
  return Math.floor((a * perMille) / 1000);
}

/** Quadratic level curve as a permille multiplier (1-based level):
 *  1000 + lin*(L-1) + quad*(L-1)^2. At L=1 it is exactly 1000 (×1.0). */
export function polyPermille(level: number, linPerMille: number, quadPerMille: number): number {
  const d = level - 1;
  return 1000 + linPerMille * d + quadPerMille * d * d;
}

/** Linear permille curve with a hard cap: min(1000 + per*(L-1), cap). */
export function cappedLinear(level: number, perMille: number, capPerMille: number): number {
  return Math.min(1000 + perMille * (level - 1), capPerMille);
}

/** Scaled formation/animation clock: a phaseTick advanced by a speed multiplier.
 *  At 1000‰ this is identity, so level-1 behavior is bit-for-bit unchanged. */
export function scaledPhase(phaseTick: number, speedPerMille: number): number {
  return Math.floor((phaseTick * speedPerMille) / 1000);
}

/** Did the scaled clock cross a period boundary between phaseTick-1 and phaseTick?
 *  Needed because at speed > 1000 the scaled clock can step by >1, so a plain
 *  `scaled % period === 0` test would miss triggers. */
export function crossedPeriod(phaseTick: number, speedPerMille: number, period: number): boolean {
  if (period <= 0 || phaseTick <= 0) return false;
  const prev = scaledPhase(phaseTick - 1, speedPerMille);
  const now = scaledPhase(phaseTick, speedPerMille);
  return Math.floor(now / period) > Math.floor(prev / period);
}
