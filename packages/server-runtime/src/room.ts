import { FNV1a, PRNG } from "@ascii-game/core-math";
import type { ServerGameModule } from "@ascii-game/game-engine-sdk";
import type {
  BaseGameState, BaseInput, BotDifficulty, GamePhase, IBotController,
  ReplayFrame, ReplayRecording, RoomInitConfig, ServerFrame, SysInput,
} from "@ascii-game/shared-types";
import { LEADERBOARD_TTL_SECONDS, MAX_REPLAY_FRAMES, periodStamps } from "@ascii-game/shared-types";
import { ClientFrameSchema } from "@ascii-game/shared-types/schemas/protocol";
import type { Logger } from "./logger";
import { TokenBucket } from "./rate-limit";
import type { RoomStore } from "./store";
import type { Telemetry } from "./telemetry";

/** Narrow socket seam so the runtime stays runtime-agnostic (STANDARDS §2);
 *  apps/game-server adapts Bun's ServerWebSocket to it. */
export interface RoomSocket {
  send(message: string): void;
  close(code?: number, reason?: string): void;
}

export interface RoomOptions {
  disconnectGraceMs: number;
  maxFrameBytes: number;
  rateLimit: { capacity: number; refillPerSecond: number };
  now: () => number;
  /** Wall-ms per turn-based bot think "scheduler tick" (docs/BOTS.md §1.5: think
   *  delay is a deterministic tick COUNT; only its wall pacing lives here). */
  botSchedulerTickMs: number;
}

interface BotSeat<TState, TInput> {
  playerId: string;
  difficulty: BotDifficulty;
  controller: IBotController<TState, TInput> | null;
  prng: PRNG;
}

/**
 * One live room (docs/FOUNDATION.md §4): FSM LOBBY→PLAYING→FINISHED driven by the
 * runtime (explicit host START — the F-27 class of deadlock is structurally
 * impossible), one input queue fed by sockets and bot seats through the same
 * validation pipeline, disconnect grace + GC, per-game persistence.
 */
export class Room<TState extends BaseGameState, TInput extends BaseInput, TBalance> {
  public state: TState;
  public tick = 0;
  public hostId: string;

  private readonly engine;
  private readonly sockets = new Map<string, RoomSocket>();
  private readonly usernames = new Map<string, string>();
  private readonly buckets = new Map<string, TokenBucket>();
  private readonly leaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private botTurnTimer: ReturnType<typeof setTimeout> | null = null;
  private queue: TInput[] = [];
  private readonly bots: BotSeat<TState, TInput>[] = [];
  private destroyed = false;
  // Replay recorder (ROADMAP 4B++): the ordered log of every engine.update call, so
  // a finished match replays from seed + config + this. Null when the game doesn't
  // support replay, or when the room was restored from a snapshot (partial history).
  private replay: ReplayFrame[] | null = null;
  private replayTruncated = false;

  constructor(
    public readonly roomId: string,
    private readonly module: ServerGameModule<TState, TInput, TBalance>,
    private readonly config: RoomInitConfig<TBalance>,
    hostId: string,
    botDifficulties: BotDifficulty[],
    private readonly store: RoomStore,
    private readonly log: Logger,
    private readonly telemetry: Telemetry,
    private readonly opts: RoomOptions,
    restoredState: TState | null,
    private readonly onEmpty: (roomId: string) => void,
  ) {
    this.engine = module.createEngine(config);
    this.state = restoredState ?? this.engine.initialize();
    this.tick = this.state.tick;
    this.hostId = hostId;

    // Record the input log from a fresh room only — a restored snapshot has no
    // history before the restore, so its replay would be partial (4B++).
    if (module.manifest.config.supportsReplay && restoredState === null) {
      this.replay = [];
    }

    // Bot seats exist from room creation so the lobby shows them and
    // minPlayersToStart counts them (docs/BOTS.md §1.5).
    botDifficulties.slice(0, module.manifest.config.botSupport?.maxBots ?? 0).forEach((difficulty, i) => {
      const playerId = `bot:${roomId}:${i}`;
      if (this.state.seats.find(s => s.playerId === playerId)) return; // restored state
      this.applySys([{ type: "SYS_JOIN", playerId, username: `BOT_${difficulty}_${i + 1}`, kind: "BOT" }]);
      const seat = this.state.seats.find(s => s.playerId === playerId)!;
      const prng = PRNG.fromState(
        FNV1a.hash(new TextEncoder().encode(`${config.seed}:${playerId}`).buffer as ArrayBuffer) || 1,
      );
      this.bots.push({
        playerId,
        difficulty,
        controller: module.createBot ? module.createBot(seat, difficulty, config) : null,
        prng,
      });
    });
  }

  /** Every state advance funnels through here so the replay log captures the exact
   *  ordered (inputs, tick) sequence the engine saw (4B++). `step` marks a realtime
   *  tick advance — the frames a viewer renders — vs. a SYS-only apply. */
  private applyUpdate(inputs: (TInput | SysInput)[], tick: number, step: boolean): TState {
    if (this.replay && !this.replayTruncated) {
      if (this.replay.length >= MAX_REPLAY_FRAMES) {
        this.replayTruncated = true;
        this.log.warn("replay recording truncated", { roomId: this.roomId, frames: this.replay.length });
      } else {
        const frame: ReplayFrame = { t: tick };
        if (inputs.length > 0) frame.i = inputs.slice();
        if (step) frame.s = 1;
        this.replay.push(frame);
      }
    }
    return this.engine.update(this.state, inputs, tick);
  }

  private applySys(inputs: SysInput[]): void {
    this.state = this.applyUpdate(inputs, this.tick, false);
  }

  private currentPhase(): GamePhase {
    return this.state.phase;
  }

  private broadcast(frame: ServerFrame<TState>): void {
    const message = JSON.stringify(frame);
    for (const ws of this.sockets.values()) ws.send(message);
  }

  private sendTo(playerId: string, frame: ServerFrame<TState>): void {
    this.sockets.get(playerId)?.send(JSON.stringify(frame));
  }

  private rosterFrame(): ServerFrame<TState> {
    return { t: "ROSTER", seats: this.state.seats, hostId: this.hostId, phase: this.state.phase };
  }

  private humanCount(): number {
    return this.state.seats.filter(s => s.kind === "HUMAN").length;
  }

  private syncStore(): void {
    this.store.syncPlayers(this.roomId, this.humanCount(), this.bots.length)
      .catch(e => this.log.error("store syncPlayers failed", { roomId: this.roomId, error: String(e) }));
  }

  // --- lifecycle -------------------------------------------------------------

  public join(playerId: string, username: string, ws: RoomSocket): void {
    const pending = this.leaveTimers.get(playerId);
    if (pending) {
      clearTimeout(pending);
      this.leaveTimers.delete(playerId);
    }
    this.sockets.get(playerId)?.close(4000, "replaced by a newer connection");
    this.sockets.set(playerId, ws);
    this.usernames.set(playerId, username);
    this.buckets.set(playerId, new TokenBucket(this.opts.rateLimit.capacity, this.opts.rateLimit.refillPerSecond, this.opts.now()));

    if (!this.hostId) this.hostId = playerId; // ad-hoc rooms: first joiner hosts
    this.applySys([{ type: "SYS_JOIN", playerId, username, kind: "HUMAN" }]);

    this.broadcast(this.rosterFrame());
    this.sendTo(playerId, { t: "STATE", tick: this.tick, state: this.state });
    this.syncStore();
  }

  public disconnect(playerId: string): void {
    if (this.destroyed) return;
    this.sockets.delete(playerId);
    this.buckets.delete(playerId);
    const seat = this.state.seats.find(s => s.playerId === playerId);
    if (seat) seat.connected = false;
    this.broadcast(this.rosterFrame());

    const timer = setTimeout(() => this.leaveNow(playerId), this.opts.disconnectGraceMs);
    this.leaveTimers.set(playerId, timer);
  }

  private leaveNow(playerId: string): void {
    if (this.destroyed) return;
    this.leaveTimers.delete(playerId);
    this.applySys([{ type: "SYS_LEAVE", playerId }]);
    this.broadcast(this.rosterFrame());
    this.syncStore();
    if (this.humanCount() === 0) {
      this.onEmpty(this.roomId);
      return;
    }
    this.maybeScheduleBotTurn(); // the leaver may have held the turn
  }

  public destroy(): void {
    this.destroyed = true;
    for (const t of this.leaveTimers.values()) clearTimeout(t);
    this.leaveTimers.clear();
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.botTurnTimer) clearTimeout(this.botTurnTimer);
    for (const ws of this.sockets.values()) ws.close(4001, "room closed");
    this.sockets.clear();
    this.store.deleteRoom(this.roomId, this.config.gameId)
      .catch(e => this.log.error("store deleteRoom failed", { roomId: this.roomId, error: String(e) }));
  }

  public hasConnectedSockets(): boolean {
    return this.sockets.size > 0;
  }

  // --- inbound frames ----------------------------------------------------------

  public handleFrame(playerId: string, raw: string | Uint8Array): void {
    if (this.destroyed) return;
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    if (text.length > this.opts.maxFrameBytes) {
      this.reject(playerId, "frame too large");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.reject(playerId, "invalid JSON");
      return;
    }
    const frame = ClientFrameSchema.safeParse(parsed);
    if (!frame.success) {
      this.reject(playerId, "invalid envelope");
      return;
    }

    if (frame.data.t === "PONG") return;
    if (frame.data.t === "START") {
      this.startRequested(playerId);
      return;
    }

    // INPUT
    const bucket = this.buckets.get(playerId);
    if (!bucket || !bucket.tryTake(this.opts.now())) {
      this.reject(playerId, "rate limited");
      return;
    }
    const input = this.module.inputSchema.safeParse(frame.data.d);
    if (!input.success) {
      this.reject(playerId, "invalid input payload");
      return;
    }
    const stamped = input.data as TInput;
    stamped.playerId = playerId; // identity comes from the token, never the payload
    const username = this.usernames.get(playerId) ?? "";
    if (!this.engine.validateInput({ playerId, username }, stamped, this.state)) {
      this.reject(playerId, "rejected by engine validateInput");
      return;
    }

    if (this.module.manifest.config.tickRateHz > 0) {
      this.queue.push(stamped);
    } else {
      this.applyEventDriven([stamped]);
    }
  }

  private reject(playerId: string, reason: string): void {
    this.telemetry.rejectedInputsTotal++;
    this.log.warn("input rejected", { roomId: this.roomId, playerId, reason });
  }

  private startRequested(playerId: string): void {
    if (playerId !== this.hostId) {
      this.sendTo(playerId, { t: "ERROR", code: "NOT_HOST", message: "only the host can start the game" });
      return;
    }
    if (this.state.phase !== "LOBBY") return;
    this.applySys([{ type: "SYS_START", playerId }]);
    // applySys reassigns this.state — read via a call so TS drops its narrowing
    if (this.currentPhase() !== "PLAYING") {
      this.sendTo(playerId, {
        t: "ERROR", code: "NOT_ENOUGH_PLAYERS",
        message: `need at least ${this.config.minPlayersToStart} players`,
      });
      return;
    }
    this.broadcast({ t: "PHASE", phase: this.state.phase });
    this.broadcast(this.rosterFrame());
    this.broadcast({ t: "STATE", tick: this.tick, state: this.state });
    this.store.setRoomStatus(this.roomId, "PLAYING")
      .catch(e => this.log.error("store setRoomStatus failed", { roomId: this.roomId, error: String(e) }));
    this.armTurnTimer();
    this.maybeScheduleBotTurn();
  }

  // --- simulation --------------------------------------------------------------

  /** One realtime tick: bot inputs first (same validation), then the drained queue. */
  public stepRealtime(): void {
    if (this.destroyed || this.state.phase !== "PLAYING") return;
    const t0 = this.opts.now();

    for (const bot of this.bots) {
      const outputs = bot.controller?.onTick?.(this.state, this.tick, bot.prng) ?? [];
      for (const input of outputs) {
        input.playerId = bot.playerId;
        if (this.engine.validateInput({ playerId: bot.playerId, username: "" }, input, this.state)) {
          this.queue.push(input);
        }
      }
    }

    const inputs = this.queue;
    this.queue = [];
    this.state = this.applyUpdate(inputs, this.tick, true);
    this.tick++;
    this.broadcast({ t: "STATE", tick: this.tick, state: this.state });
    this.telemetry.lastTickLatencyMs = this.opts.now() - t0;
    if (this.state.phase === "FINISHED") this.finish();
  }

  /** Turn-based path: every accepted input applies immediately (tickRateHz === 0). */
  private applyEventDriven(inputs: (TInput | SysInput)[]): void {
    this.tick++;
    this.state = this.applyUpdate(inputs, this.tick, true);
    this.broadcast({ t: "STATE", tick: this.tick, state: this.state });
    this.persistIfConfigured();
    if (this.state.phase === "FINISHED") {
      this.finish();
      return;
    }
    this.armTurnTimer();
    this.maybeScheduleBotTurn();
  }

  /** Turn-based bot driver (docs/BOTS.md §1.5): whenever the turn lands on a bot
   *  seat, wait a deterministic think-delay drawn from the seat's PRNG, then apply
   *  its onTurn through the same validation as humans. The 45 s SYS_TURN_TIMEOUT
   *  stays armed as the backstop if the bot passes or emits something invalid. */
  private maybeScheduleBotTurn(): void {
    if (this.module.manifest.config.tickRateHz > 0) return;
    const turnFn = this.module.currentTurnPlayerId;
    if (!turnFn || this.state.phase !== "PLAYING") return;
    if (this.botTurnTimer) {
      clearTimeout(this.botTurnTimer);
      this.botTurnTimer = null;
    }
    const bot = this.bots.find(b => b.playerId === turnFn(this.state));
    if (!bot?.controller?.onTurn) return;

    const profile = this.module.manifest.config.botSupport?.profiles[bot.difficulty];
    const delayTicks = profile
      ? bot.prng.rangeFixed(profile.thinkDelayTicksMin, profile.thinkDelayTicksMax)
      : 1;
    this.botTurnTimer = setTimeout(() => {
      this.botTurnTimer = null;
      if (this.destroyed || this.state.phase !== "PLAYING") return;
      if (turnFn(this.state) !== bot.playerId) return; // turn moved (raced a timeout)
      const input = bot.controller!.onTurn!(this.state, this.tick, bot.prng);
      if (input) {
        input.playerId = bot.playerId;
        if (this.engine.validateInput({ playerId: bot.playerId, username: "" }, input, this.state)) {
          this.applyEventDriven([input]);
          return;
        }
        this.reject(bot.playerId, "bot input rejected by engine validateInput");
      }
    }, delayTicks * this.opts.botSchedulerTickMs);
  }

  private armTurnTimer(): void {
    const ms = this.module.manifest.config.turnTimerMs;
    if (!ms || this.module.manifest.config.tickRateHz > 0) return;
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.turnTimer = setTimeout(() => {
      if (this.state.phase === "PLAYING") {
        this.applyEventDriven([{ type: "SYS_TURN_TIMEOUT", deadlineTick: this.tick } as SysInput]);
      }
    }, ms);
  }

  private persistIfConfigured(): void {
    if (this.module.manifest.config.persistence !== "REDIS_SNAPSHOT") return;
    const serialized = new TextDecoder().decode(this.engine.serializeState(this.state));
    this.store.saveState(this.roomId, serialized)
      .catch(e => this.log.error("store saveState failed", { roomId: this.roomId, error: String(e) }));
  }

  private finish(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.broadcast({ t: "PHASE", phase: "FINISHED" });
    this.store.setRoomStatus(this.roomId, "FINISHED")
      .catch(e => this.log.error("store setRoomStatus failed", { roomId: this.roomId, error: String(e) }));
    this.recordResults();
    this.persistReplay();
  }

  /** Persist the recorded input log so the match can be re-simulated (4B++). */
  private persistReplay(): void {
    if (!this.replay || this.replay.length === 0) return;
    const recording: ReplayRecording = {
      v: 1,
      gameId: this.config.gameId,
      seed: this.config.seed,
      ...(this.config.gameOptions ? { gameOptions: this.config.gameOptions } : {}),
      frames: this.replay,
      finalTick: this.tick,
      ...(this.replayTruncated ? { truncated: true } : {}),
    };
    // Challenge replays must outlive the weekly board (8d) so the ghost pointer
    // never dangles; ordinary replays keep the default TTL.
    const challenge = this.config.gameOptions?.challenge;
    const ttl = challenge
      ? LEADERBOARD_TTL_SECONDS[challenge === "DAILY" ? "day" : "week"]
      : undefined;
    this.store.saveReplay(this.config.gameId, this.roomId, recording, ttl)
      .catch(e => this.log.error("store saveReplay failed", { roomId: this.roomId, error: String(e) }));
  }

  /** RAM-stats capture (ROADMAP 4B-2): read final per-player results through the
   *  game's extractResult seam, resolve names from HUMAN seats, and record the
   *  day/week/month leaderboards plus level checkpoints. Server-side only —
   *  clients are never trusted with scores. */
  private recordResults(): void {
    const extract = this.module.extractResult;
    if (!extract) return;
    let results;
    try {
      results = extract(this.state);
    } catch (e) {
      this.log.error("extractResult threw", { roomId: this.roomId, error: String(e) });
      return;
    }
    const humanNames = new Map(
      this.state.seats.filter(s => s.kind === "HUMAN").map(s => [s.playerId, s.username]),
    );
    const scores = results
      .filter(r => r.score > 0 && humanNames.has(r.playerId))
      .map(r => ({ name: humanNames.get(r.playerId)!, score: r.score }));
    if (scores.length > 0) {
      const now = new Date(this.opts.now());
      this.store.recordResults(this.config.gameId, scores, now, this.config.gameOptions?.challenge)
        .catch(e => this.log.error("store recordResults failed", { roomId: this.roomId, error: String(e) }));
      // Ghost-race (4B++): rank THIS run for the day's/week's pace ghost by its top
      // human score, keyed by roomId (its replay is the ghost). Only challenge rooms.
      const challenge = this.config.gameOptions?.challenge;
      if (challenge) {
        const stamp = periodStamps(now)[challenge === "DAILY" ? "day" : "week"];
        const maxScore = Math.max(...scores.map(s => s.score));
        const ttl = LEADERBOARD_TTL_SECONDS[challenge === "DAILY" ? "day" : "week"];
        this.store.saveChallengeBest(this.config.gameId, challenge, stamp, this.roomId, maxScore, ttl)
          .catch(e => this.log.error("store saveChallengeBest failed", { roomId: this.roomId, error: String(e) }));
      }
    }
    for (const r of results) {
      const name = humanNames.get(r.playerId);
      if (name && r.level !== undefined && r.level >= 2) {
        this.store.saveCheckpoint(this.config.gameId, name, r.level)
          .catch(e => this.log.error("store saveCheckpoint failed", { roomId: this.roomId, error: String(e) }));
      }
    }
  }

  public pingAll(): void {
    this.broadcast({ t: "PING" });
  }
}
