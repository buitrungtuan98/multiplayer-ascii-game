import { FixedPoint, IsometricMath, Vector2 } from "@ascii-game/core-math";

/**
 * Presentation-side coordinate mapping (docs/FOUNDATION.md §5.2). Replaces the four
 * hardcoded camX=400/camY=100 literals; keeps float-mediated IsometricMath firmly on
 * the client, outside determinism scope (F-20).
 */
export class Camera {
  constructor(
    public readonly mode: "ISO" | "TOPDOWN",
    public offsetX: number,
    public offsetY: number,
    /** TOPDOWN only: screen pixels per fixed-point unit (×1000). */
    public readonly pixelsPerUnit: number = 1,
  ) {}

  public toScreen(fx: number, fy: number, out: Vector2): void {
    if (this.mode === "ISO") {
      IsometricMath.toScreen(fx, fy, out);
      out.x += this.offsetX;
      out.y += this.offsetY;
      return;
    }
    out.x = FixedPoint.toFloat(fx) * this.pixelsPerUnit + this.offsetX;
    out.y = FixedPoint.toFloat(fy) * this.pixelsPerUnit + this.offsetY;
  }

  public toGrid(screenX: number, screenY: number, out: Vector2): void {
    if (this.mode === "ISO") {
      IsometricMath.toGrid(screenX - this.offsetX, screenY - this.offsetY, out);
      return;
    }
    out.x = FixedPoint.fromFloat((screenX - this.offsetX) / this.pixelsPerUnit);
    out.y = FixedPoint.fromFloat((screenY - this.offsetY) / this.pixelsPerUnit);
  }
}
