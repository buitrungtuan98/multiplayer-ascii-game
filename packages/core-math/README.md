# @ascii-game/core-math

**Purpose** — Shared deterministic math for all game engines: fixed-point arithmetic (scale 1000), a seeded PRNG, `FNV1a` state hashing (the canonical checksum per standards §3), flow-field pathfinding, lerp helpers, and isometric grid/screen conversion.

**Status** — Partial. Widely used and functional, but not fully deterministic yet: `FixedPoint.mul`/`div` route through native float multiply/divide before `Math.floor`, and `IsometricMath` converts to floats internally (review [F-20](../../docs/ARCHITECTURE_REVIEW.md)). There is no `BinaryEncoder` module — older docs claimed one that never existed (review [F-05](../../docs/ARCHITECTURE_REVIEW.md)).

**Public API / Endpoints**

- `FixedPoint`, `FP_MULTIPLIER` — fixed-point conversion and arithmetic (scale 1000).
- `PRNG` — seeded Park–Miller generator; `next()`, `rangeFixed(min, max)`.
- `FNV1a.hash(buffer)` — 32-bit FNV-1a over an `ArrayBuffer`; the one canonical state hash (standards §3).
- `Vector2`, `Vector2Pool` — pooled 2D vectors for allocation-free hot loops.
- `FlowField` — 8-direction integration-field pathfinding over a cost grid.
- `LerpMath.lerpFixed(start, end, t)` — fixed-point interpolation (t in 0..1000).
- `IsometricMath.toScreen` / `toGrid` — grid-to-pixel conversion for the 2.5D renderer (client-side; float-based, see F-20).

**Usage**

```ts
import { PRNG, FixedPoint, FNV1a } from "@ascii-game/core-math";

const rng = new PRNG(roomConfig.seed);
const speed = FixedPoint.mul(baseSpeed, rng.rangeFixed(900, 1100));
const checksum = FNV1a.hash(engine.serializeState(state));
```

**Scripts**

- `lint` — run ESLint over `src/`.
- No tests yet (ROADMAP P0.3) — despite standards §7 requiring unit tests for this package.

**Links**

- Root [README](../../README.md) · [Services and ports](../../README.md#services-and-ports)
- [ARCHITECTURE.md](../../ARCHITECTURE.md) · determinism policy: [ENGINEERING_STANDARDS.md §3](../../docs/ENGINEERING_STANDARDS.md)
- Related: [`shared-types`](../shared-types/README.md) · `game-logic-*` packages · [`lockstep-engine`](../lockstep-engine/README.md)
