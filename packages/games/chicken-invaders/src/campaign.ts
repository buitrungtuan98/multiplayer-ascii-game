// Campaign shape (ROADMAP 4B-6): level → mode, enemy composition, difficulty
// curves, and boss segment geometry. Pure and PRNG-free (composition is fully
// determined by the level, so formations are predictable and never perturb the
// engine's RNG stream). Integer/permille math only — determinism policy §3.

import { cappedLinear, mulPermille, polyPermille } from "@ascii-game/game-engine-sdk";
import type { ChickenInvadersBalance, ChickenWaveMode } from "@ascii-game/shared-types/games/chicken-invaders";

export const KIND = { GRUNT: 0, SWARM: 1, TANK: 2, DIVER: 3, SHOOTER: 4, PHANTOM: 5 } as const;

type Bal = ChickenInvadersBalance;

/** hp multiplier (permille) for a level: 1000 + 150ΔL + 2ΔL². */
export const hpMult = (level: number, bal: Bal): number =>
  polyPermille(level, bal.hpCurve.linPermille, bal.hpCurve.quadPermille);

/** speed multiplier (permille) for a level, capped: min(1000 + 30ΔL, 2500). */
export const speedMult = (level: number, bal: Bal): number =>
  cappedLinear(level, bal.speedCurve.linPermille, bal.speedCurve.capPermille);

/** enemy fire-density multiplier (permille): 1000 + 20ΔL. */
export const rateMult = (level: number, bal: Bal): number =>
  1000 + bal.rateCurve.linPermille * (level - 1);

/** Level GRUNT-base hp before per-kind and co-op scaling. */
export const levelBaseHp = (level: number, bal: Bal): number =>
  mulPermille(bal.chickenBaseHp, hpMult(level, bal));

/** Per-million egg roll for a formation enemy of a kind at a level (capped). */
export function eggRateMicro(level: number, kind: number, bal: Bal): number {
  const k = bal.enemyKinds[kind] ?? bal.enemyKinds[0];
  const base = mulPermille(bal.eggRateMicroBase, rateMult(level, bal));
  return Math.min(mulPermille(base, k.firePermille), bal.eggRateMicroCap);
}

/** Boss explicit cooldown at a level: max(floor, floor(baseTicks × 1000 / rateMult)). */
export function bossCooldown(level: number, baseTicks: number, bal: Bal): number {
  return Math.max(bal.minEnemyFireCooldownTicks, Math.floor((baseTicks * 1000) / rateMult(level, bal)));
}

/** Egg fall speed at a level: base speeds up at half strength of the enemy speed curve. */
export function eggFallSpeed(level: number, bal: Bal): number {
  const extra = mulPermille(speedMult(level, bal) - 1000, bal.eggFallLevelCouplingPermille);
  return mulPermille(bal.eggFallSpeedFixed, 1000 + extra);
}

/** Which screen a level presents. Precedence: main boss (÷10) → mini boss (÷5) →
 *  bonus round the level after each main boss (11,21,…) → formation. */
export function levelMode(level: number, bal: Bal): ChickenWaveMode {
  if (level % bal.mainBossEveryNLevels === 0) return "MAIN_BOSS";
  if (level % bal.miniBossEveryNLevels === 0) return "MINI_BOSS";
  if (level > 1 && (level - 1) % bal.mainBossEveryNLevels === 0) {
    // Alternate meteor / gift by decade (11 meteor, 21 gift, 31 meteor, …).
    return Math.floor((level - 1) / bal.mainBossEveryNLevels) % 2 === 1 ? "BONUS_METEOR" : "BONUS_GIFT";
  }
  return "FORMATION";
}

/** How many of each non-grunt kind appear at a level (integer ramps, capped at a
 *  full row). Introduced progressively; grunts fill the rest. */
export function kindCounts(level: number, bal: Bal): { swarm: number; tank: number; diver: number; shooter: number; phantom: number; grunt: number } {
  const ramp = (intro: number, div: number) =>
    level < intro ? 0 : Math.min(bal.formationCols, 1 + Math.floor((level - intro) / div));
  const swarm = ramp(bal.kindIntroLevels.swarm, bal.kindRampDivisors.swarm);
  const tank = ramp(bal.kindIntroLevels.tank, bal.kindRampDivisors.tank);
  const diver = ramp(bal.kindIntroLevels.diver, bal.kindRampDivisors.diver);
  const shooter = ramp(bal.kindIntroLevels.shooter, bal.kindRampDivisors.shooter);
  const phantom = ramp(bal.kindIntroLevels.phantom, bal.kindRampDivisors.phantom);
  const total = bal.formationRows * bal.formationCols;
  const grunt = Math.max(0, total - swarm - tank - diver - shooter - phantom);
  return { swarm, tank, diver, shooter, phantom, grunt };
}

// Column visitation orders per row so introduced kinds sit in readable bands.
const CENTER_OUT = [3, 4, 2, 5, 1, 6, 0, 7];
const EDGES_IN = [0, 7, 1, 6, 2, 5, 3, 4];

/** Deterministic kind for each (row, col) slot given a level's counts. Row 0 =
 *  tanks (center-out) then phantoms; row 1 = divers (from col level%2) + swarm;
 *  row 2 = shooters (edges-in); everything else GRUNT. PRNG-free. */
export function slotKind(level: number, row: number, col: number, bal: Bal): number {
  const c = kindCounts(level, bal);
  if (row === 0) {
    const rank = CENTER_OUT.indexOf(col);
    if (rank < c.tank) return KIND.TANK;
    if (rank < c.tank + c.phantom) return KIND.PHANTOM;
  } else if (row === 1) {
    const start = level % 2;
    // Divers occupy every other column starting at `start`.
    const diverCols: number[] = [];
    for (let x = start; x < bal.formationCols && diverCols.length < c.diver; x += 2) diverCols.push(x);
    if (diverCols.includes(col)) return KIND.DIVER;
    // Swarm fills the remaining row-1 columns, left to right.
    const swarmCols: number[] = [];
    for (let x = 0; x < bal.formationCols && swarmCols.length < c.swarm; x++) {
      if (!diverCols.includes(x)) swarmCols.push(x);
    }
    if (swarmCols.includes(col)) return KIND.SWARM;
  } else if (row === 2) {
    const rank = EDGES_IN.indexOf(col);
    if (rank < c.shooter) return KIND.SHOOTER;
  }
  return KIND.GRUNT;
}

/** Deterministic 0..1000 hash for the i-th boss segment, from the boss seg seed. */
function segHash(segSeed: number, i: number): number {
  let h = (segSeed ^ Math.imul(i + 1, 2654435761)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  return h % 1001;
}

/** Space-Invaders erosion: which segment indices are destroyed at the current hp,
 *  in a fixed per-boss order, plus the current weak-segment index among the
 *  survivors (moves each 10% hp bucket). All derived — no per-segment state. */
export function bossSegments(
  hpPermilleRemaining: number, // hp*1000/maxHp
  segSeed: number,
  bal: Bal,
): { alive: boolean[]; weakIndex: number } {
  const total = bal.bossSegCols * bal.bossSegRows;
  // Destruction order = segments sorted by their hash (stable per boss).
  const order = Array.from({ length: total }, (_, i) => i)
    .sort((a, b) => segHash(segSeed, a) - segHash(segSeed, b) || a - b);
  const erodable = mulPermille(total, bal.bossErosionPermille); // keep ≥ (1-erosion) of the body
  const destroyedCount = Math.min(erodable, Math.floor(((1000 - hpPermilleRemaining) * erodable) / 1000));
  const alive = new Array(total).fill(true);
  for (let i = 0; i < destroyedCount; i++) alive[order[i]] = false;

  const survivors: number[] = [];
  for (let i = 0; i < total; i++) if (alive[i]) survivors.push(i);
  // Weak point walks the survivors by 10% hp bucket.
  const bucket = Math.floor((hpPermilleRemaining * 10) / 1000); // 0..10
  const weakIndex = survivors.length > 0
    ? survivors[segHash(segSeed, 100 + bucket) % survivors.length]
    : -1;
  return { alive, weakIndex };
}
