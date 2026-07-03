# @ascii-game/game-simulator

**Purpose** — Headless bot-vs-bot harness ([BOTS.md §3](../../docs/BOTS.md)): runs a game's engine with bot seats for N ticks with no sockets or timers, then asserts the determinism gate (same seed twice → identical FNV-1a replay hash) and the liveness gate (state keeps changing; games with bots reach a terminal state within budget). Doubles as the per-title CI acceptance gate for Phase 2 ("green 10k-tick simulator run").

**Status** — Implemented (dev-only; never deployed).

**Public API / Endpoints** — `simulate(module, {seed, bots, ticks})` returning `{replayHash, finalPhase, finalTick, …}` · CLI: `bun run src/cli.ts <gameId> [--bots 2] [--difficulty EASY] [--seed 42] [--ticks 10000] [--runs 2]` (multiple runs re-assert the determinism gate).

**Usage**

```sh
bun run src/cli.ts zombie-invasion --bots 1 --ticks 5000 --seed 7   # from packages/game-simulator
```

**Scripts** — `lint` · `typecheck` · `test` (the determinism/liveness gates).

**Links** — [root README](../../README.md) · [BOTS.md](../../docs/BOTS.md) · [server-runtime](../server-runtime/README.md) · [game-engine-sdk](../game-engine-sdk/README.md).
