// Room persistence + metadata behind one interface (docs/FOUNDATION.md §4.6):
// RedisRoomStore in production, MemoryRoomStore in tests. Room listing uses the
// rooms:index:<gameId> set — never redis.keys() (F-17).

import Redis from "ioredis";
import type {
  BotDifficulty, ChallengePeriod, GameRoomOptions, LeaderboardPeriod, ReplayRecording,
} from "@ascii-game/shared-types";
import {
  CHECKPOINT_TTL_SECONDS, LEADERBOARD_TTL_SECONDS, REPLAY_TTL_SECONDS, StatsKeys,
  normalizeStatsName, periodStamps,
} from "@ascii-game/shared-types";

export interface StoredRoomMeta {
  gameId: string;
  seed: number;
  hostId: string;
  hostName: string;
  visibility: "PUBLIC" | "PRIVATE";
  maxPlayers: number;
  bots: BotDifficulty[];
  /** Per-room options JSON field written by the lobby (ROADMAP 4B-1). */
  gameOptions?: GameRoomOptions;
}

/** Defensive parse of the Redis `gameOptions` hash field (STANDARDS §6: validate at
 *  the boundary). Corrupt/absent/foreign shapes become `undefined`, never a throw. */
export function parseGameOptions(raw: string | undefined | null): GameRoomOptions | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const out: GameRoomOptions = {};
    const startLevel = (parsed as { startLevel?: unknown }).startLevel;
    if (typeof startLevel === "number" && Number.isInteger(startLevel) && startLevel > 1) {
      out.startLevel = startLevel;
    }
    // NORMAL is the engine default, so only EASY/HARD are worth carrying (4B+).
    const difficulty = (parsed as { difficulty?: unknown }).difficulty;
    if (difficulty === "EASY" || difficulty === "HARD") {
      out.difficulty = difficulty;
    }
    // Seed-challenge marker (4B++): the engine ignores it, but recordResults uses it
    // to also rank the run on the dedicated challenge board.
    const challenge = (parsed as { challenge?: unknown }).challenge;
    if (challenge === "DAILY" || challenge === "WEEKLY") {
      out.challenge = challenge;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

/** One finished-game leaderboard write: display name + best score. */
export interface ResultWrite {
  name: string;
  score: number;
}

export interface RoomStore {
  getRoomMeta(roomId: string): Promise<StoredRoomMeta | null>;
  setRoomStatus(roomId: string, status: "WAITING" | "PLAYING" | "FINISHED"): Promise<void>;
  syncPlayers(roomId: string, humanCount: number, botCount: number): Promise<void>;
  saveState(roomId: string, serialized: string): Promise<void>;
  loadState(roomId: string): Promise<string | null>;
  deleteRoom(roomId: string, gameId: string): Promise<void>;
  // --- RAM stats (ROADMAP 4B-2): day/week/month boards + name-keyed checkpoints ---
  /** ZADD GT into the current day/week/month boards (each name keeps its best).
   *  When `challenge` is set (4B++), the run also ranks on the dedicated shared-seed
   *  challenge board for the matching period. */
  recordResults(gameId: string, entries: ResultWrite[], now: Date, challenge?: ChallengePeriod): Promise<void>;
  /** Monotonic max of the highest campaign level reached by this player name. */
  saveCheckpoint(gameId: string, name: string, level: number): Promise<void>;
  /** Persist a finished room's replay (ROADMAP 4B++), TTL'd; overwrites by roomId.
   *  `ttlSeconds` overrides the default so a challenge replay outlives its period. */
  saveReplay(gameId: string, roomId: string, recording: ReplayRecording, ttlSeconds?: number): Promise<void>;
  /** Rank a finished challenge RUN for the ghost-race (ROADMAP 4B++): ZADD GT
   *  roomId with the run's top human score, per (game, kind, stamp). Top = ghost. */
  saveChallengeBest(gameId: string, kind: ChallengePeriod, stamp: string, roomId: string, score: number, ttlSeconds: number): Promise<void>;
}

export class RedisRoomStore implements RoomStore {
  private redis: Redis;

  constructor(redisUrl: string) {
    this.redis = new Redis(redisUrl);
  }

  public async getRoomMeta(roomId: string): Promise<StoredRoomMeta | null> {
    const h = await this.redis.hgetall(`room:${roomId}:metadata`);
    if (!h || !h.gameId) return null;
    return {
      gameId: h.gameId,
      seed: parseInt(h.seed || "0", 10),
      hostId: h.host || "",
      hostName: h.hostName || "",
      visibility: (h.visibility as "PUBLIC" | "PRIVATE") || "PUBLIC",
      maxPlayers: parseInt(h.maxPlayers || "0", 10),
      bots: h.bots ? (JSON.parse(h.bots) as BotDifficulty[]) : [],
      gameOptions: parseGameOptions(h.gameOptions),
    };
  }

  public async setRoomStatus(roomId: string, status: "WAITING" | "PLAYING" | "FINISHED"): Promise<void> {
    const key = `room:${roomId}:metadata`;
    if (await this.redis.exists(key)) {
      await this.redis.hset(key, "status", status);
      await this.redis.publish("lobby_updates", "update");
    }
  }

  public async syncPlayers(roomId: string, humanCount: number, botCount: number): Promise<void> {
    const key = `room:${roomId}:metadata`;
    if (await this.redis.exists(key)) {
      await this.redis.hset(key, "players", String(humanCount + botCount), "botCount", String(botCount));
      await this.redis.publish("lobby_updates", "update");
    }
  }

  public async saveState(roomId: string, serialized: string): Promise<void> {
    await this.redis.set(`room:${roomId}:state`, serialized);
  }

  public async loadState(roomId: string): Promise<string | null> {
    return this.redis.get(`room:${roomId}:state`);
  }

  public async deleteRoom(roomId: string, gameId: string): Promise<void> {
    await this.redis.del(`room:${roomId}:metadata`, `room:${roomId}:state`);
    await this.redis.srem(`rooms:index:${gameId}`, roomId);
    await this.redis.publish("lobby_updates", "update");
  }

  public async recordResults(gameId: string, entries: ResultWrite[], now: Date, challenge?: ChallengePeriod): Promise<void> {
    if (entries.length === 0) return;
    const stamps = periodStamps(now);
    const pipeline = this.redis.multi();
    for (const period of Object.keys(stamps) as LeaderboardPeriod[]) {
      const key = StatsKeys.leaderboard(gameId, period, stamps[period]);
      for (const e of entries) {
        const name = normalizeStatsName(e.name);
        if (name) pipeline.zadd(key, "GT", e.score, name);
      }
      pipeline.expire(key, LEADERBOARD_TTL_SECONDS[period]);
    }
    if (challenge) {
      const period: LeaderboardPeriod = challenge === "DAILY" ? "day" : "week";
      const key = StatsKeys.challenge(gameId, challenge, stamps[period]);
      for (const e of entries) {
        const name = normalizeStatsName(e.name);
        if (name) pipeline.zadd(key, "GT", e.score, name);
      }
      pipeline.expire(key, LEADERBOARD_TTL_SECONDS[period]);
    }
    await pipeline.exec();
  }

  public async saveCheckpoint(gameId: string, name: string, level: number): Promise<void> {
    if (!normalizeStatsName(name) || !Number.isInteger(level) || level < 2) return;
    const key = StatsKeys.checkpoint(gameId, name);
    const current = parseInt((await this.redis.get(key)) || "1", 10);
    if (level > current) {
      await this.redis.set(key, String(level), "EX", CHECKPOINT_TTL_SECONDS);
    } else {
      await this.redis.expire(key, CHECKPOINT_TTL_SECONDS); // refresh retention on activity
    }
  }

  public async saveReplay(gameId: string, roomId: string, recording: ReplayRecording, ttlSeconds = REPLAY_TTL_SECONDS): Promise<void> {
    await this.redis.set(StatsKeys.replay(gameId, roomId), JSON.stringify(recording), "EX", ttlSeconds);
  }

  public async saveChallengeBest(gameId: string, kind: ChallengePeriod, stamp: string, roomId: string, score: number, ttlSeconds: number): Promise<void> {
    // One round-trip, atomic set+TTL (like recordResults) so a crash between the
    // two can't leave the ghost pointer without an expiry.
    const key = StatsKeys.challengeBest(gameId, kind, stamp);
    await this.redis.multi().zadd(key, "GT", score, roomId).expire(key, ttlSeconds).exec();
  }
}

export class MemoryRoomStore implements RoomStore {
  public metas = new Map<string, StoredRoomMeta>();
  public statuses = new Map<string, string>();
  public players = new Map<string, { humans: number; bots: number }>();
  public states = new Map<string, string>();
  public deleted: string[] = [];

  public async getRoomMeta(roomId: string): Promise<StoredRoomMeta | null> {
    return this.metas.get(roomId) ?? null;
  }
  public async setRoomStatus(roomId: string, status: "WAITING" | "PLAYING" | "FINISHED"): Promise<void> {
    this.statuses.set(roomId, status);
  }
  public async syncPlayers(roomId: string, humanCount: number, botCount: number): Promise<void> {
    this.players.set(roomId, { humans: humanCount, bots: botCount });
  }
  public async saveState(roomId: string, serialized: string): Promise<void> {
    this.states.set(roomId, serialized);
  }
  public async loadState(roomId: string): Promise<string | null> {
    return this.states.get(roomId) ?? null;
  }
  public async deleteRoom(roomId: string, _gameId: string): Promise<void> {
    this.metas.delete(roomId);
    this.states.delete(roomId);
    this.deleted.push(roomId);
  }

  /** boards: leaderboard key → (name → best score); same GT semantics as Redis. */
  public boards = new Map<string, Map<string, number>>();
  public checkpoints = new Map<string, number>();

  public async recordResults(gameId: string, entries: ResultWrite[], now: Date, challenge?: ChallengePeriod): Promise<void> {
    const stamps = periodStamps(now);
    const writeBoard = (key: string) => {
      const board = this.boards.get(key) ?? new Map<string, number>();
      for (const e of entries) {
        const name = normalizeStatsName(e.name);
        if (name && e.score > (board.get(name) ?? -Infinity)) board.set(name, e.score);
      }
      this.boards.set(key, board);
    };
    for (const period of Object.keys(stamps) as LeaderboardPeriod[]) {
      writeBoard(StatsKeys.leaderboard(gameId, period, stamps[period]));
    }
    if (challenge) {
      const period: LeaderboardPeriod = challenge === "DAILY" ? "day" : "week";
      writeBoard(StatsKeys.challenge(gameId, challenge, stamps[period]));
    }
  }

  public async saveCheckpoint(gameId: string, name: string, level: number): Promise<void> {
    if (!normalizeStatsName(name) || !Number.isInteger(level) || level < 2) return;
    const key = StatsKeys.checkpoint(gameId, name);
    this.checkpoints.set(key, Math.max(this.checkpoints.get(key) ?? 1, level));
  }

  /** replays: replay key → recording (last write wins), for tests. */
  public replays = new Map<string, ReplayRecording>();
  public async saveReplay(gameId: string, roomId: string, recording: ReplayRecording, _ttlSeconds?: number): Promise<void> {
    this.replays.set(StatsKeys.replay(gameId, roomId), recording);
  }

  /** challengeBests: challengeBest key → (roomId → best score), GT semantics. */
  public challengeBests = new Map<string, Map<string, number>>();
  public async saveChallengeBest(gameId: string, kind: ChallengePeriod, stamp: string, roomId: string, score: number, _ttlSeconds: number): Promise<void> {
    const key = StatsKeys.challengeBest(gameId, kind, stamp);
    const board = this.challengeBests.get(key) ?? new Map<string, number>();
    if (score > (board.get(roomId) ?? -Infinity)) board.set(roomId, score);
    this.challengeBests.set(key, board);
  }
}
