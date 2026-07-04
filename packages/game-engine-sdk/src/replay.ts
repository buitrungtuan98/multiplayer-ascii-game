import type {
  BaseGameState, BaseInput, ReplayFrame, RoomInitConfig, SysInput,
} from "@ascii-game/shared-types";
import type { BaseGameEngine } from "./base-engine";

/**
 * Re-simulate a recorded input log (ROADMAP 4B++). Feeds each frame's (inputs, tick)
 * to a fresh engine in the recorded order; because the engine is deterministic
 * (F-32), this reproduces the exact match from seed + config alone — no per-frame
 * state was stored. Returns a snapshot after every realtime step (`frame.s`), i.e.
 * the states a live client rendered as STATE broadcasts; SYS-only frames advance
 * state without emitting a render snapshot. Each snapshot is an independent deep
 * copy (serialize round-trip), safe to hold and interpolate between.
 */
export function replayStates<TState extends BaseGameState, TInput extends BaseInput, TBalance>(
  createEngine: (config: RoomInitConfig<TBalance>) => BaseGameEngine<TState, TInput, TBalance>,
  config: RoomInitConfig<TBalance>,
  frames: ReplayFrame[],
): TState[] {
  const engine = createEngine(config);
  let state = engine.initialize();
  const out: TState[] = [];
  for (const f of frames) {
    state = engine.update(state, (f.i ?? []) as (TInput | SysInput)[], f.t);
    if (f.s) out.push(engine.deserializeState(engine.serializeState(state)));
  }
  return out;
}
