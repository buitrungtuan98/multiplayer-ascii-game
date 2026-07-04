// Pure joystick quantization (ROADMAP 4B-3): raw thumb offsets (permille of the
// stick radius) → discrete values with a dead zone and engage/release hysteresis,
// emitting ONLY on change so callers can send-on-change within the input budget.
// Sector math uses integer tangent-slope comparisons (no trig — the repo lint
// bans Math.sin/atan2 in SDK packages, and slopes are cheaper anyway).

export type JoystickMode = 'horizontal' | 'octant' | 'analog';

export interface JoystickQuantizerOptions {
  mode: JoystickMode;
  /** |offset| must exceed this to leave neutral (default 300‰). */
  engagePermille?: number;
  /** Hysteresis: must drop below this to re-enter neutral (default 180‰). */
  releasePermille?: number;
}

export interface JoystickValue {
  x: number;
  y: number;
}

/** 8 compass sectors, 45° each, index 0 = E, clockwise in screen coordinates
 *  (y grows downward). Values are d-pad-style permille units. */
const SECTORS: JoystickValue[] = [
  { x: 1000, y: 0 },      // 0 E
  { x: 1000, y: 1000 },   // 1 SE
  { x: 0, y: 1000 },      // 2 S
  { x: -1000, y: 1000 },  // 3 SW
  { x: -1000, y: 0 },     // 4 W
  { x: -1000, y: -1000 }, // 5 NW
  { x: 0, y: -1000 },     // 6 N
  { x: 1000, y: -1000 },  // 7 NE
];

// Slopes ×10⁴: sector boundaries sit at 22.5°; keeping a sector tolerates ±10°
// more (32.5°), so re-entry needs to clear 12.5° on the far side.
const TAN_22_5 = 4142;
const TAN_32_5 = 6371;
const TAN_12_5 = 2217;

/** Base classification with exact 22.5° boundaries. */
function sectorOf(x: number, y: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  if (ay * 10_000 <= ax * TAN_22_5) return x > 0 ? 0 : 4;      // E / W
  if (ax * 10_000 <= ay * TAN_22_5) return y > 0 ? 2 : 6;      // S / N
  if (x > 0) return y > 0 ? 1 : 7;                             // SE / NE
  return y > 0 ? 3 : 5;                                        // SW / NW
}

/** Is (x,y) within ±32.5° of the sector center (the ±10° hysteresis band)? */
function withinSectorBand(sector: number, x: number, y: number): boolean {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  switch (sector) {
    case 0: return x > 0 && ay * 10_000 <= x * TAN_32_5;
    case 4: return x < 0 && ay * 10_000 <= -x * TAN_32_5;
    case 2: return y > 0 && ax * 10_000 <= y * TAN_32_5;
    case 6: return y < 0 && ax * 10_000 <= -y * TAN_32_5;
    // Diagonals: within [12.5°, 77.5°] of the axis pair, in the right quadrant.
    case 1: return x > 0 && y > 0 && y * 10_000 >= x * TAN_12_5 && x * 10_000 >= y * TAN_12_5;
    case 3: return x < 0 && y > 0 && y * 10_000 >= ax * TAN_12_5 && ax * 10_000 >= y * TAN_12_5;
    case 5: return x < 0 && y < 0 && ay * 10_000 >= ax * TAN_12_5 && ax * 10_000 >= ay * TAN_12_5;
    case 7: return x > 0 && y < 0 && ay * 10_000 >= x * TAN_12_5 && x * 10_000 >= ay * TAN_12_5;
    default: return false;
  }
}

export class JoystickQuantizer {
  private readonly mode: JoystickMode;
  private readonly engage: number;
  private readonly release: number;
  private current: JoystickValue = { x: 0, y: 0 };
  private sector = -1; // octant mode: engaged sector index, -1 = neutral

  constructor(opts: JoystickQuantizerOptions) {
    this.mode = opts.mode;
    this.engage = opts.engagePermille ?? 300;
    this.release = opts.releasePermille ?? 180;
  }

  public value(): JoystickValue {
    return { ...this.current };
  }

  /** Feed a raw offset; returns the new quantized value when it changed, else null. */
  public feed(xPermille: number, yPermille: number): JoystickValue | null {
    const next = this.quantize(xPermille, yPermille);
    if (next.x === this.current.x && next.y === this.current.y) return null;
    this.current = next;
    return { ...next };
  }

  /** Back to neutral (pointer up/cancel); returns the change event or null. */
  public reset(): JoystickValue | null {
    this.sector = -1;
    if (this.current.x === 0 && this.current.y === 0) return null;
    this.current = { x: 0, y: 0 };
    return { x: 0, y: 0 };
  }

  private quantize(x: number, y: number): JoystickValue {
    const r2 = x * x + y * y;
    switch (this.mode) {
      case 'horizontal': {
        const held = this.current.x;
        if (x > this.engage) return { x: 1, y: 0 };
        if (x < -this.engage) return { x: -1, y: 0 };
        // inside the engage band: hold direction until |x| drops below release
        if (held !== 0 && Math.abs(x) >= this.release && Math.sign(x) === held) {
          return { x: held, y: 0 };
        }
        return { x: 0, y: 0 };
      }
      case 'octant': {
        if (this.sector === -1) {
          if (r2 < this.engage * this.engage) return { x: 0, y: 0 };
          this.sector = sectorOf(x, y);
          return { ...SECTORS[this.sector] };
        }
        if (r2 < this.release * this.release) {
          this.sector = -1;
          return { x: 0, y: 0 };
        }
        if (!withinSectorBand(this.sector, x, y)) this.sector = sectorOf(x, y);
        return { ...SECTORS[this.sector] };
      }
      case 'analog': {
        const engaged = this.current.x !== 0 || this.current.y !== 0;
        const gate = engaged ? this.release : this.engage;
        if (r2 < gate * gate) return { x: 0, y: 0 };
        const step = (v: number) => Math.round(Math.max(-1000, Math.min(1000, v)) / 100) * 100;
        return { x: step(x), y: step(y) };
      }
    }
  }
}
