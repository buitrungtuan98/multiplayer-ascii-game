// Ghost / replay (ROADMAP 4B++): a finished match replays from (seed + config +
// the ordered input log) — no per-frame state is stored (determinism, F-32). The
// server records every engine.update call in order; the client re-simulates.

import type { GameRoomOptions } from "./manifest";

/** One recorded engine.update call. `t` is the tick value passed to update; `i`
 *  the inputs (game or SYS), omitted when empty; `s:1` marks a realtime step (the
 *  render frames — one STATE broadcast each), absent for a SYS-only apply. Kept
 *  terse: a typical run is thousands of frames, most just `{t,s:1}`. */
export interface ReplayFrame {
  t: number;
  i?: unknown[];
  s?: 1;
}

/** A persisted, self-contained replay. Config beyond seed/options is rebuilt from
 *  the manifest at playback (balance/map are versioned with the code). */
export interface ReplayRecording {
  v: 1;
  gameId: string;
  seed: number;
  gameOptions?: GameRoomOptions;
  frames: ReplayFrame[];
  /** Highest tick reached (last realtime step). */
  finalTick: number;
  /** Set when recording hit MAX_REPLAY_FRAMES and stopped — the tail is missing. */
  truncated?: boolean;
}

/** Replays auto-expire from the RAM store (coordination state, not durable). */
export const REPLAY_TTL_SECONDS = 2 * 86400;

/** Hard cap on recorded frames (~6.7 min at 30 Hz). Bounds per-room memory and the
 *  stored blob; a run that exceeds it stops recording and is flagged `truncated`. */
export const MAX_REPLAY_FRAMES = 12000;
