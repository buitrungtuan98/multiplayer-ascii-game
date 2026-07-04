import { FNV1a, PRNG } from "@ascii-game/core-math";
import { canonicalSerialize, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type {
  BaseGameState, BaseInput, BotDifficulty, IBotController, RoomInitConfig, Seat, SysInput,
} from "@ascii-game/shared-types";

export interface SimulationOptions {
  seed: number;
  bots: BotDifficulty[];
  ticks: number;
  /** Fold the state hash into the replay hash every N ticks. */
  hashEvery?: number;
  /** Per-room options threaded to the engine (e.g. campaign startLevel). */
  gameOptions?: RoomInitConfig<unknown>["gameOptions"];
}

export interface SimulationResult {
  /** Rolling FNV-1a over periodic canonical state hashes — the replay fingerprint. */
  replayHash: number;
  finalPhase: string;
  finalTick: number;
  seats: number;
}

/**
 * Headless bot-vs-bot simulation (docs/BOTS.md §3): the determinism gate (same seed →
 * identical replayHash), the liveness gate (games must progress/terminate), and the
 * raw material for balance reports. Bots run exactly as in the server runtime: same
 * validateInput gate, PRNG per seat derived from the room seed.
 */
export function simulate<TState extends BaseGameState, TInput extends BaseInput, TBalance>(
  module: ServerGameModule<TState, TInput, TBalance>,
  opts: SimulationOptions,
): SimulationResult {
  const cfg = module.manifest.config;
  const config: RoomInitConfig<TBalance> = {
    roomId: "sim",
    gameId: cfg.gameId,
    maxPlayers: cfg.maxPlayers,
    minPlayersToStart: cfg.minPlayersToStart,
    seed: opts.seed,
    balance: cfg.balance,
    mapDimensions: cfg.mapDimensions,
    gameOptions: opts.gameOptions,
  };
  const engine = module.createEngine(config);
  let state = engine.initialize();

  // Seat the bots, then start.
  const joins: SysInput[] = opts.bots.map((difficulty, i) => ({
    type: "SYS_JOIN",
    playerId: `bot:sim:${i}`,
    username: `BOT_${difficulty}_${i}`,
    kind: "BOT",
  }));
  state = engine.update(state, [...joins, { type: "SYS_START", playerId: "bot:sim:0" }], 0);

  const controllers: { c: IBotController<TState, TInput> | null; prng: PRNG; seat: Seat }[] =
    opts.bots.map((difficulty, i) => {
      const seat = state.seats.find(s => s.playerId === `bot:sim:${i}`)!;
      return {
        c: module.createBot ? module.createBot(seat, difficulty, config) : null,
        prng: PRNG.fromState(
          FNV1a.hash(new TextEncoder().encode(`${opts.seed}:bot:sim:${i}`).buffer as ArrayBuffer) || 1,
        ),
        seat,
      };
    });

  const hashEvery = opts.hashEvery ?? 100;
  let replayHash = 2166136261 >>> 0;
  const fold = (h: number) => {
    replayHash = (replayHash ^ h) >>> 0;
    replayHash = Math.imul(replayHash, 16777619) >>> 0;
  };

  const turnBased = cfg.tickRateHz === 0 && !!module.currentTurnPlayerId;
  for (let tick = 1; tick <= opts.ticks; tick++) {
    let inputs: (TInput | SysInput)[];
    if (turnBased) {
      // One iteration = one turn: drive the seat that owns it, exactly like the
      // runtime's bot-turn scheduler (minus the wall-clock think delay).
      const currentId = module.currentTurnPlayerId!(state);
      const bot = controllers.find(b => b.seat.playerId === currentId);
      const input = bot?.c?.onTurn?.(state, tick, bot.prng) ?? null;
      if (input) input.playerId = bot!.seat.playerId;
      const valid = input
        && engine.validateInput({ playerId: input.playerId, username: "" }, input, state);
      // A passing/invalid seat falls back to the runtime's backstop: SYS_TURN_TIMEOUT.
      inputs = valid ? [input] : [{ type: "SYS_TURN_TIMEOUT", deadlineTick: tick }];
    } else {
      const collected: TInput[] = [];
      for (const bot of controllers) {
        const outs = bot.c?.onTick?.(state, tick, bot.prng) ?? [];
        for (const input of outs) {
          input.playerId = bot.seat.playerId;
          if (engine.validateInput({ playerId: bot.seat.playerId, username: "" }, input, state)) {
            collected.push(input);
          }
        }
      }
      inputs = collected;
    }
    state = engine.update(state, inputs, tick);
    if (tick % hashEvery === 0) {
      fold(FNV1a.hash(new TextEncoder().encode(canonicalSerialize(state)).buffer as ArrayBuffer));
    }
    if (state.phase === "FINISHED") break;
  }

  fold(FNV1a.hash(new TextEncoder().encode(canonicalSerialize(state)).buffer as ArrayBuffer));
  return {
    replayHash,
    finalPhase: state.phase,
    finalTick: state.tick,
    seats: state.seats.length,
  };
}
