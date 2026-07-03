import { FNV1a } from "@ascii-game/core-math";
import type { BaseGameState, BaseInput, RoomInitConfig, SysInput } from "@ascii-game/shared-types";
import type { BaseGameEngine } from "../base-engine";
import { canonicalSerialize } from "../serialize";

export interface GoldenScript<TInput extends BaseInput> {
  totalTicks: number;
  /** Inputs (game or SYS_*) injected at each tick. Must be a pure function of tick. */
  inputsAt(tick: number): (TInput | SysInput)[];
}

export interface GoldenResult {
  hash: number;
  /** Two fresh-instance runs produced identical hashes. */
  doubleRunOk: boolean;
  /**
   * Mid-script, the state was serialized, the engine REPLACED with a fresh instance,
   * and the run continued from the deserialized snapshot — the outcome must match.
   * This is what catches authoritative state hidden on the engine instance (F-32).
   */
  roundTripOk: boolean;
}

/**
 * The golden-master harness (docs/FOUNDATION.md §9.1). Every invocation enforces the
 * purity contract for free: double-run + mid-script round-trip.
 */
export function runGolden<TState extends BaseGameState, TInput extends BaseInput, TBalance>(
  createEngine: (config: RoomInitConfig<TBalance>) => BaseGameEngine<TState, TInput, TBalance>,
  config: RoomInitConfig<TBalance>,
  script: GoldenScript<TInput>,
): GoldenResult {
  const plain = replay(createEngine, config, script, false);
  const second = replay(createEngine, config, script, false);
  const roundTrip = replay(createEngine, config, script, true);
  return {
    hash: plain,
    doubleRunOk: plain === second,
    roundTripOk: plain === roundTrip,
  };
}

function replay<TState extends BaseGameState, TInput extends BaseInput, TBalance>(
  createEngine: (config: RoomInitConfig<TBalance>) => BaseGameEngine<TState, TInput, TBalance>,
  config: RoomInitConfig<TBalance>,
  script: GoldenScript<TInput>,
  roundTripMidway: boolean,
): number {
  let engine = createEngine(config);
  let state = engine.initialize();
  const midpoint = Math.floor(script.totalTicks / 2);
  for (let tick = 0; tick <= script.totalTicks; tick++) {
    state = engine.update(state, script.inputsAt(tick), tick);
    if (roundTripMidway && tick === midpoint) {
      // Simulate a worker restart: snapshot, fresh engine, restore.
      const snapshot = engine.serializeState(state);
      engine = createEngine(config);
      state = engine.deserializeState(snapshot);
    }
  }
  return FNV1a.hash(new TextEncoder().encode(canonicalSerialize(state)).buffer as ArrayBuffer);
}
