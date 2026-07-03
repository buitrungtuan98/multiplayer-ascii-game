# @ascii-game/game-engine-sdk

**Purpose** — The engine SDK every game builds on ([FOUNDATION.md §3](../../docs/FOUNDATION.md)): `BaseGameEngine` owns seats, phase transitions (runtime-driven `SYS_*` inputs), PRNG-in-state rehydration, and canonical serialization; `MovementSystem` provides the shared fixed-point movement steps; the golden harness enforces the purity contract (double-run + fresh-instance snapshot round-trip).

**Status** — Implemented. Consumed by every `packages/games/*` package and the golden-master test suites.

**Public API / Endpoints** — `BaseGameEngine<TState, TInput>` (abstract: `initState`, `onPlayerJoin`, `onPlayerLeave`, `reduce`, `isGameOver`; optional `onGameStart`, `onTurnTimeout`, `validateGameInput`) · `ServerGameModule` · `MovementSystem` · `canonicalSerialize` · `runGolden`.

**Usage** — extend `BaseGameEngine`, export a `ServerGameModule` from your game's `./engine` entrypoint; pin goldens with `runGolden(createEngine, config, script)`.

**Scripts** — `lint` · `typecheck` · `test`.

**Links** — [root README](../../README.md) · [FOUNDATION.md](../../docs/FOUNDATION.md) · [shared-types](../shared-types/README.md).
