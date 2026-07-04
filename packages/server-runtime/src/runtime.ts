import { FNV1a } from "@ascii-game/core-math";
import type { ServerGameModule } from "@ascii-game/game-engine-sdk";
import type { BaseGameState, BaseInput, RoomInitConfig } from "@ascii-game/shared-types";
import type { Logger } from "./logger";
import { Room, type RoomOptions, type RoomSocket } from "./room";
import type { RoomStore } from "./store";
import { Telemetry } from "./telemetry";

export interface RuntimeOptions {
  /** Reconnect window before a disconnected player is removed from the game. */
  disconnectGraceMs?: number;
  /** Allow rooms without lobby metadata (dev / tests); seed derives from the room id. */
  allowAdHocRooms?: boolean;
  maxFrameBytes?: number;
  rateLimit?: { capacity: number; refillPerSecond: number };
  now?: () => number;
  /** Tests drive stepRealtime() manually; production leaves this on. */
  autoTick?: boolean;
  /** Wall-ms per turn-based bot think tick (tests shrink it; default 250 ms). */
  botSchedulerTickMs?: number;
}

/**
 * Runtime-agnostic room coordinator: one instance hosts one game (module) and owns
 * every live room, the shared tick interval, and the keepalive. The Bun.serve/WS
 * wiring lives in apps/game-server (STANDARDS §2 keeps Bun APIs out of packages).
 */
export class GameRuntime<TState extends BaseGameState, TInput extends BaseInput, TBalance> {
  public readonly telemetry: Telemetry;
  public readonly rooms = new Map<string, Room<TState, TInput, TBalance>>();
  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private pingInterval: ReturnType<typeof setInterval> | null = null;
  private readonly roomOpts: RoomOptions;
  private readonly allowAdHocRooms: boolean;

  constructor(
    public readonly module: ServerGameModule<TState, TInput, TBalance>,
    private readonly store: RoomStore,
    private readonly log: Logger,
    opts: RuntimeOptions = {},
  ) {
    this.telemetry = new Telemetry(module.manifest.config.gameId);
    this.allowAdHocRooms = opts.allowAdHocRooms ?? false;
    // Rate limit resolution: explicit runtime opts (tests/ops) → the game's
    // manifest inputPolicy (ROADMAP 4B-1) → the conservative default.
    const inputPolicy = module.manifest.config.inputPolicy;
    this.roomOpts = {
      disconnectGraceMs: opts.disconnectGraceMs ?? 30_000,
      maxFrameBytes: opts.maxFrameBytes ?? 4096,
      rateLimit: opts.rateLimit
        ?? (inputPolicy
          ? { capacity: inputPolicy.burst, refillPerSecond: inputPolicy.ratePerSecond }
          : { capacity: 10, refillPerSecond: 5 }),
      now: opts.now ?? (() => Date.now()),
      botSchedulerTickMs: opts.botSchedulerTickMs ?? 250,
    };

    const hz = module.manifest.config.tickRateHz;
    if (hz > 0 && (opts.autoTick ?? true)) {
      this.tickInterval = setInterval(() => {
        for (const room of this.rooms.values()) room.stepRealtime();
      }, 1000 / hz);
    }
    // Keepalive well inside Cloudflare's ~100 s idle timeout.
    this.pingInterval = setInterval(() => {
      for (const room of this.rooms.values()) room.pingAll();
    }, 30_000);
  }

  public async getOrCreateRoom(roomId: string): Promise<Room<TState, TInput, TBalance> | null> {
    const existing = this.rooms.get(roomId);
    if (existing) return existing;

    const meta = await this.store.getRoomMeta(roomId);
    if (!meta && !this.allowAdHocRooms) return null;
    if (meta && meta.gameId !== this.module.manifest.config.gameId) return null;

    const cfg = this.module.manifest.config;
    const config: RoomInitConfig<TBalance> = {
      roomId,
      gameId: cfg.gameId,
      maxPlayers: meta?.maxPlayers || cfg.maxPlayers,
      minPlayersToStart: cfg.minPlayersToStart,
      seed: meta?.seed || (FNV1a.hash(new TextEncoder().encode(roomId).buffer as ArrayBuffer) || 1),
      balance: cfg.balance,
      mapDimensions: cfg.mapDimensions,
      gameOptions: meta?.gameOptions,
    };

    let restored: TState | null = null;
    if (cfg.persistence === "REDIS_SNAPSHOT") {
      const serialized = await this.store.loadState(roomId);
      if (serialized) {
        try {
          restored = JSON.parse(serialized) as TState;
        } catch (e) {
          this.log.error("corrupt snapshot ignored", { roomId, error: String(e) });
        }
      }
    }

    const room = new Room<TState, TInput, TBalance>(
      roomId, this.module, config,
      meta?.hostId ?? "",
      meta?.bots ?? [],
      this.store, this.log, this.telemetry, this.roomOpts,
      restored,
      (id) => this.closeRoom(id),
    );
    this.rooms.set(roomId, room);
    this.telemetry.activeRooms = this.rooms.size;
    this.log.info("room created", { roomId, seed: config.seed, bots: meta?.bots?.length ?? 0 });
    return room;
  }

  public closeRoom(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    this.rooms.delete(roomId);
    room.destroy();
    this.telemetry.activeRooms = this.rooms.size;
    this.log.info("room closed", { roomId });
  }

  public stop(): void {
    if (this.tickInterval) clearInterval(this.tickInterval);
    if (this.pingInterval) clearInterval(this.pingInterval);
    for (const roomId of [...this.rooms.keys()]) this.closeRoom(roomId);
  }
}

export type { RoomSocket };
