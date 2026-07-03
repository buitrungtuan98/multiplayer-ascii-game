// Wire protocol envelope for the game runtime (docs/FOUNDATION.md §4.5).
// JSON text frames; zod schemas in ./schemas/protocol validate the client→server side.

import type { GamePhase } from "./manifest";
import type { Seat } from "./engine";

// client → server
export type ClientFrame<TInput = unknown> =
  | { t: 'INPUT'; d: TInput }
  | { t: 'START' }
  | { t: 'PONG' };

// server → client
export type ServerFrame<TState = unknown> =
  | { t: 'STATE'; tick: number; state: TState }
  | { t: 'ROSTER'; seats: Seat[]; hostId: string; phase: GamePhase }
  | { t: 'PHASE'; phase: GamePhase; countdownMs?: number }
  | { t: 'ERROR'; code: string; message: string }
  | { t: 'PING' };
