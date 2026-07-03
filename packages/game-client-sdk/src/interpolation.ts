import { LerpMath } from "@ascii-game/core-math";
import type { Entity } from "@ascii-game/shared-types";

export interface InterpolationSample<TState> {
  prev: TState;
  target: TState;
  /** 0..1000 fixed-point interpolation ratio between prev and target. */
  tLerp: number;
}

/**
 * The prev/target/tLerp buffer that the legacy join page hand-rolled per game with
 * hardcoded 33.3/66.6 divisors — driven by the game's tickRateHz instead
 * (docs/FOUNDATION.md §5.2). tickRateHz === 0 (turn-based) means no interpolation.
 */
export class InterpolationBuffer<TState> {
  private prev: TState | null = null;
  private target: TState | null = null;
  private lastPushMs = 0;
  private readonly tickIntervalMs: number;

  constructor(tickRateHz: number, private readonly now: () => number = () => performance.now()) {
    this.tickIntervalMs = tickRateHz > 0 ? 1000 / tickRateHz : 0;
  }

  public push(state: TState): void {
    this.prev = this.target ?? state;
    this.target = state;
    this.lastPushMs = this.now();
  }

  public sample(): InterpolationSample<TState> | null {
    if (!this.prev || !this.target) return null;
    if (this.tickIntervalMs === 0) return { prev: this.target, target: this.target, tLerp: 1000 };
    const elapsed = this.now() - this.lastPushMs;
    const tLerp = Math.min(1000, Math.floor((elapsed / this.tickIntervalMs) * 1000));
    return { prev: this.prev, target: this.target, tLerp };
  }
}

/** Fixed-point lerp of an entity's position against its previous snapshot by id. */
export function interpolateEntity(
  prevEntities: Entity[] | undefined,
  target: Entity,
  tLerp: number,
): { x: number; y: number } {
  const prev = prevEntities?.find(e => e.id === target.id);
  if (!prev) return { x: target.x, y: target.y };
  return {
    x: LerpMath.lerpFixed(prev.x, target.x, tLerp),
    y: LerpMath.lerpFixed(prev.y, target.y, tLerp),
  };
}
