# @ascii-game/lockstep-engine

**Purpose** — Scaffolding for lockstep netcode: a `TickContext`/`ILockstepEntity` contract for tick-driven entities, a `Checksum` hash for desync detection, and a client-side `JitterBuffer` for interpolation. Contains no timer loop itself — hosts are expected to drive it.

**Status** — Partial. Implemented, but not yet consumed by any client or server (review [F-07](../../docs/ARCHITECTURE_REVIEW.md)). Its `Checksum` implementation diverges from the canonical `core-math` `FNV1a` (shift-add multiply vs `Math.imul`) and is slated for retirement per standards §3 — do not build new checksum logic on it. `JitterBuffer.getLerpTargets` returns a hardcoded `ratio: 500` rather than computing the real interpolation ratio.

**Public API / Endpoints**

- `TickContext` — `{ tick, deltaTimeMs }` passed to entity updates.
- `ILockstepEntity` — `{ id, update(ctx) }` contract for lockstep participants.
- `Checksum.hashBuffer(buffer)` — 32-bit hash over a `Uint8Array` (Deprecated path: use `core-math` `FNV1a` instead, standards §3).
- `JitterBuffer<T>` — `push`, `getLerpTargets`, `cleanup`; orders late-arriving states and yields lerp pairs (ratio currently hardcoded).

**Usage**

```ts
import { JitterBuffer } from "@ascii-game/lockstep-engine";

const buffer = new JitterBuffer<ZombieGameState>();
buffer.push(serverTick, state);
const targets = buffer.getLerpTargets(clientTick); // { from, to, ratio } | null
```

**Scripts**

- `lint` — run ESLint over `src/`.
- No tests yet (ROADMAP P0.3).

**Links**

- Root [README](../../README.md) · [Services and ports](../../README.md#services-and-ports)
- [ARCHITECTURE.md](../../ARCHITECTURE.md) · findings: [ARCHITECTURE_REVIEW.md](../../docs/ARCHITECTURE_REVIEW.md) (F-07)
- Related: [`core-math`](../core-math/README.md) (canonical `FNV1a`) · [`shared-types`](../shared-types/README.md)
