import { PRNG } from "@ascii-game/core-math";
import type {
  BaseGameState, BaseInput, PlayerMetadata, RoomInitConfig, Seat, SysInput,
} from "@ascii-game/shared-types";
import { canonicalSerialize } from "./serialize";

/**
 * Lifecycle-owning base class for every game engine (docs/FOUNDATION.md §3.2).
 *
 * The base owns what the four legacy engines each copy-pasted: seat bookkeeping,
 * phase transitions (driven by runtime-injected SYS_* inputs — never discovered
 * inside game code, which caused the F-27 deadlock), PRNG rehydration from
 * `state.rngState` (F-32), and default serialization.
 *
 * Purity contract (Decision D4): `update` uses ownership semantics — the caller
 * passes a state it exclusively owns and discards its reference; in-place mutation
 * is allowed. Enforcement is mechanical: the golden harness always double-runs on
 * fresh instances and round-trips serialization mid-script.
 */
export abstract class BaseGameEngine<
  TState extends BaseGameState,
  TInput extends BaseInput,
  TBalance = Record<string, number>,
> {
  constructor(protected readonly config: RoomInitConfig<TBalance>) {}

  public initialize(): TState {
    const rng = new PRNG(this.config.seed);
    const state = {
      phase: 'LOBBY',
      seats: [],
      rngState: 0,
      tick: 0,
      ...this.initState(rng),
    } as unknown as TState;
    state.rngState = rng.getState();
    return state;
  }

  /** Game-specific fields of the initial state (map, decks, neutral entities …). */
  protected abstract initState(rng: PRNG): Omit<TState, keyof BaseGameState>;

  /** Spawn/deal for a newly seated player. */
  protected abstract onPlayerJoin(state: TState, seat: Seat, rng: PRNG): void;

  /** Clean up a leaver (their seat is removed by the base after this hook runs). */
  protected abstract onPlayerLeave(state: TState, seat: Seat): void;

  /** One simulation step over game inputs. Runs only while PLAYING. */
  protected abstract reduce(state: TState, inputs: TInput[], tick: number, rng: PRNG): TState;

  protected abstract isGameOver(state: TState): boolean;

  /** Optional hook fired on the LOBBY→PLAYING transition (e.g. flip Uno's first card). */
  protected onGameStart?(state: TState, rng: PRNG): void;

  /** Optional hook for SYS_TURN_TIMEOUT (turn-based games: auto-draw/skip). */
  protected onTurnTimeout?(state: TState, rng: PRNG): void;

  /** Game-specific rule validation on top of the base guard. */
  protected validateGameInput(_player: PlayerMetadata, _input: TInput, _state: TState): boolean {
    return true;
  }

  public update(state: TState, inputs: (TInput | SysInput)[], tick: number): TState {
    const rng = PRNG.fromState(state.rngState);
    state.tick = tick;

    const gameInputs: TInput[] = [];
    for (const input of inputs) {
      if (input.type === 'SYS_JOIN') {
        const sys = input as Extract<SysInput, { type: 'SYS_JOIN' }>;
        if (!state.seats.find(s => s.playerId === sys.playerId)) {
          const seat: Seat = {
            seatId: state.seats.length === 0 ? 0 : Math.max(...state.seats.map(s => s.seatId)) + 1,
            playerId: sys.playerId,
            username: sys.username,
            kind: sys.kind,
            connected: true,
          };
          state.seats.push(seat);
          this.onPlayerJoin(state, seat, rng);
        } else {
          state.seats.find(s => s.playerId === sys.playerId)!.connected = true; // reconnect
        }
      } else if (input.type === 'SYS_LEAVE') {
        const sys = input as Extract<SysInput, { type: 'SYS_LEAVE' }>;
        const idx = state.seats.findIndex(s => s.playerId === sys.playerId);
        if (idx !== -1) {
          this.onPlayerLeave(state, state.seats[idx]);
          state.seats.splice(idx, 1);
        }
      } else if (input.type === 'SYS_START') {
        if (state.phase === 'LOBBY' && state.seats.length >= this.config.minPlayersToStart) {
          state.phase = 'PLAYING';
          this.onGameStart?.(state, rng);
        }
      } else if (input.type === 'SYS_TURN_TIMEOUT') {
        if (state.phase === 'PLAYING') this.onTurnTimeout?.(state, rng);
      } else {
        gameInputs.push(input as TInput);
      }
    }

    let next = state;
    if (state.phase === 'PLAYING') {
      next = this.reduce(state, gameInputs, tick, rng);
      if (this.isGameOver(next)) {
        next.phase = 'FINISHED';
      }
    }

    next.rngState = rng.getState();
    return next;
  }

  /** Base guard: game inputs are only valid while PLAYING and from a seated player. */
  public validateInput(player: PlayerMetadata, input: TInput, state: TState): boolean {
    if (state.phase !== 'PLAYING') return false;
    if (!state.seats.find(s => s.playerId === player.playerId)) return false;
    if (input.playerId !== player.playerId) return false;
    return this.validateGameInput(player, input, state);
  }

  /** Canonical (key-sorted) JSON — one serializer, one hash (STANDARDS §3). */
  public serializeState(state: TState): ArrayBuffer {
    return new TextEncoder().encode(canonicalSerialize(state)).buffer as ArrayBuffer;
  }

  public deserializeState(buffer: ArrayBuffer): TState {
    return JSON.parse(new TextDecoder().decode(buffer)) as TState;
  }
}
