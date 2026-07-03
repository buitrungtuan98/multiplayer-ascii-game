# @ascii-game/core-math

**Purpose** — Shared deterministic math for all game engines: fixed-point arithmetic (scale 1000), a seeded PRNG with state export/import (`getState`/`fromState` — how engines carry RNG position inside serialized state, standards §13.3), `FNV1a` state hashing (the canonical checksum per standards §3), flow-field pathfinding, lerp helpers, and isometric grid/screen conversion.

**Status** — Implemented. Unit-tested (FixedPoint edges, pinned PRNG sequences, FNV-1a vectors, FlowField, lerp — ROADMAP 0.10). Known precision note: `FixedPoint.mul`/`div` compute via JS number arithmetic before `Math.floor` — exact for products below 2^53, which every game value satisfies; `IsometricMath` is float-based by design (client-side rendering only, never game logic — F-20).

**Public API / Endpoints**

- `FixedPoint`, `FP_MULTIPLIER` — fixed-point conversion and arithmetic (scale 1000).
- `PRNG` — seeded Park–Miller generator; `next()`, `rangeFixed(min, max)`, `getState()`, `PRNG.fromState(state)`.
- `FNV1a.hash(buffer)` — 32-bit FNV-1a over an `ArrayBuffer`; the one canonical state hash (standards §3).
- `Vector2`, `Vector2Pool` — pooled 2D vectors for allocation-free hot loops.
- `FlowField` — 8-direction integration-field pathfinding over a cost grid.
- `LerpMath.lerpFixed(start, end, t)` — fixed-point interpolation (t in 0..1000).
- `IsometricMath.toScreen` / `toGrid` — grid-to-pixel conversion for the 2.5D renderer (client-side; float-based).

**Usage**

```ts
import { PRNG, FixedPoint, FNV1a } from "@ascii-game/core-math";

const rng = PRNG.fromState(state.rngState);
const speed = FixedPoint.mul(baseSpeed, rng.rangeFixed(900, 1100));
state.rngState = rng.getState();
```

**Scripts** — `lint` · `typecheck` · `test`.

**Links**

- Root [README](../../README.md) · determinism policy: [ENGINEERING_STANDARDS.md §3](../../docs/ENGINEERING_STANDARDS.md)
- Related: [`shared-types`](../shared-types/README.md) · [`game-engine-sdk`](../game-engine-sdk/README.md) · `packages/games/*`
