// Base state, seats, and system inputs shared by every engine on the SDK
// (docs/FOUNDATION.md §3.1). Cross-boundary types live here per STANDARDS §4.

import type { GamePhase } from "./manifest";

export interface Seat {
  seatId: number;
  playerId: string;
  username: string;
  kind: 'HUMAN' | 'BOT';
  connected: boolean;
}

export interface BaseGameState {
  phase: GamePhase;
  seats: Seat[];
  rngState: number;   // PRNG position carried IN state (F-32)
  tick: number;
}

export type SysInput =
  | { type: 'SYS_JOIN'; playerId: string; username: string; kind: 'HUMAN' | 'BOT' }
  | { type: 'SYS_LEAVE'; playerId: string }
  | { type: 'SYS_START'; playerId: string }
  | { type: 'SYS_TURN_TIMEOUT'; deadlineTick: number };

export interface BaseInput {
  playerId: string;
  type: string;
}

/** Generic entity model unifying the per-game shapes (docs/FOUNDATION.md §3.5). */
export interface Entity<K extends string = string, S extends string = string> {
  id: string;
  kind: K;
  ownerId: string | null;
  x: number;            // fixed-point (×1000)
  y: number;            // fixed-point (×1000)
  hp: number;
  state: S;
  targetX?: number;
  targetY?: number;
}

/** Structural RNG contract so bot/engine types need no runtime dependency on core-math. */
export interface DeterministicRng {
  next(): number;
  rangeFixed(min: number, max: number): number;
}

/** Bot contract (docs/BOTS.md §1.2): a seat whose inputs come from a pure function. */
export interface IBotController<TState, TInput> {
  readonly seatId: number;
  readonly playerId: string;
  /** REALTIME: called once per tick BEFORE the input drain. Pure in (state, tick, prng). */
  onTick?(state: TState, tick: number, prng: DeterministicRng): TInput[];
  /** TURN_BASED: called when the current turn belongs to this seat, after the think-delay. */
  onTurn?(state: TState, turnNumber: number, prng: DeterministicRng): TInput | null;
}
