import type { ZodType } from "zod";
import type {
  BaseGameState, BaseInput, BotDifficulty, GameManifest, GameResultEntry,
  IBotController, RoomInitConfig, Seat,
} from "@ascii-game/shared-types";
import type { BaseGameEngine } from "./base-engine";

/**
 * The per-game server module — everything the generic worker needs to host a game
 * (docs/FOUNDATION.md §2.2). Exported from packages/games/<id>/src/engine.ts.
 */
export interface ServerGameModule<
  TState extends BaseGameState = BaseGameState,
  TInput extends BaseInput = BaseInput,
  TBalance = Record<string, number>,
> {
  manifest: GameManifest<TBalance>;
  createEngine(config: RoomInitConfig<TBalance>): BaseGameEngine<TState, TInput, TBalance>;
  /** Validates the INPUT frame payload before it reaches the engine (F-13). */
  inputSchema: ZodType<TInput>;
  /** Bot seam (docs/BOTS.md): colocated at src/bot.ts, wired here. */
  createBot?(seat: Seat, difficulty: BotDifficulty, config: RoomInitConfig<TBalance>): IBotController<TState, TInput>;
  /** TURN_BASED games expose whose turn it is so the runtime/simulator can drive
   *  bot seats' onTurn (docs/BOTS.md §1.5) without knowing the state shape. */
  currentTurnPlayerId?(state: TState): string | null;
  /** RAM-stats seam (ROADMAP 4B-2): per-player final result read from state at
   *  FINISHED. Pure. The runtime maps playerId → seat username, drops bot seats
   *  and zero scores, and records leaderboards + level checkpoints. */
  extractResult?(state: TState): GameResultEntry[];
}
