// Weapon + overheat helpers (ROADMAP 4B-7). Pure integer math, no PRNG, no state
// floats — determinism policy §3. The firing dispatch itself lives in the engine's
// performFire (it owns chickenPos / onChickenKilled); this module holds the pure
// pieces: the damage curve, gate checks, heat bookkeeping, and gift semantics.

import { mulPermille } from "@ascii-game/game-engine-sdk";
import type {
  ChickenInvadersBalance, ChickenPlayer, WeaponType,
} from "@ascii-game/shared-types/games/chicken-invaders";

type Bal = ChickenInvadersBalance;

/** Player damage multiplier for the campaign level (curve knob). */
export function playerDamage(base: number, level: number, bal: Bal): number {
  return mulPermille(base, 1000 + bal.playerDamageLevelPermillePerLevel * (level - 1));
}

/** Can this player fire right now? (respawn cold, cooldown ready, not overheated) */
export function canFire(p: ChickenPlayer, tick: number): boolean {
  return p.respawnUntil <= tick && p.fireCooldownUntil <= tick && p.overheatUntil <= tick;
}

/** Bleed heat off each tick the gun is idle (called once per living player/tick). */
export function coolGun(p: ChickenPlayer, tick: number, bal: Bal): void {
  if (p.overheatUntil > tick) return; // pinned at max until the lock ends
  if (p.heat > 0) p.heat = Math.max(0, p.heat - bal.heatCoolPerTick);
}

/** Add a fired volley's heat; overheating locks the gun and pins the gauge full.
 *  Returns true if this shot tipped the gun into overheat. */
export function addHeat(p: ChickenPlayer, perShot: number, tick: number, bal: Bal): boolean {
  p.heat = Math.min(1000, p.heat + perShot);
  if (p.heat >= 1000) {
    p.heat = 1000;
    p.overheatUntil = tick + bal.overheatLockTicks;
    return true;
  }
  return false;
}

/** Symmetric integer offsets for an N-pellet volley, spaced by `step`. */
export function volleyOffsets(pellets: number, step: number): number[] {
  const start = -Math.floor((pellets - 1) / 2);
  return Array.from({ length: pellets }, (_, i) => (start + i) * step);
}

/** GIFT pickup weapon semantics: same type → +1 level (cap 4); different type →
 *  switch, keep the level. Death (elsewhere) drops one level, keeps the type. */
export function applyWeaponGift(p: ChickenPlayer, giftType: WeaponType | undefined): void {
  const type = giftType ?? p.weaponType;
  if (type === p.weaponType) {
    p.weaponLevel = Math.min(4, p.weaponLevel + 1) as ChickenPlayer["weaponLevel"];
  } else {
    p.weaponType = type;
  }
}
