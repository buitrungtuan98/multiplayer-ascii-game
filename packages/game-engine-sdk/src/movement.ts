import { FixedPoint, FlowField, Vector2 } from "@ascii-game/core-math";
import type { Entity } from "@ascii-game/shared-types";

/**
 * The 8-direction fixed-point movement step that was ~90% identical between the
 * AoE and SC engines (docs/FOUNDATION.md §3.5), extracted once.
 */
export class MovementSystem {
  /**
   * Advance an entity toward its target along the dominant axis.
   * Returns true when the entity arrived (state reset to IDLE by the caller).
   */
  public static stepToward(entity: Entity, speedFixed: number): boolean {
    if (entity.targetX === undefined || entity.targetY === undefined) return true;

    const dx = entity.targetX - entity.x;
    const dy = entity.targetY - entity.y;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    if (absDx < speedFixed && absDy < speedFixed) {
      entity.x = entity.targetX;
      entity.y = entity.targetY;
      return true;
    }
    if (absDx > absDy) {
      entity.x += dx > 0 ? speedFixed : -speedFixed;
    } else {
      entity.y += dy > 0 ? speedFixed : -speedFixed;
    }
    return false;
  }

  /** Zombie-style flow-field chase step (grid cells are 1.0 fixed-point units). */
  public static stepFlowField(entity: Entity, field: FlowField, speedFixed: number, tmp: Vector2): void {
    const gx = Math.floor(entity.x / 1000);
    const gy = Math.floor(entity.y / 1000);
    field.getDirectionVector(gx, gy, tmp);
    entity.x += FixedPoint.div(FixedPoint.mul(tmp.x, speedFixed), 1000);
    entity.y += FixedPoint.div(FixedPoint.mul(tmp.y, speedFixed), 1000);
  }

  /** Clamp an entity into the map (fixes the F-37 "no bounds anywhere" class). */
  public static clampToMap(entity: Entity, map: { x: number; y: number }): void {
    if (entity.x < 0) entity.x = 0;
    if (entity.y < 0) entity.y = 0;
    if (entity.x > map.x) entity.x = map.x;
    if (entity.y > map.y) entity.y = map.y;
  }
}
