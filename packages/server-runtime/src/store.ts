// Room persistence + metadata behind one interface (docs/FOUNDATION.md §4.6):
// RedisRoomStore in production, MemoryRoomStore in tests. Room listing uses the
// rooms:index:<gameId> set — never redis.keys() (F-17).

import Redis from "ioredis";
import type { BotDifficulty } from "@ascii-game/shared-types";

export interface StoredRoomMeta {
  gameId: string;
  seed: number;
  hostId: string;
  hostName: string;
  visibility: "PUBLIC" | "PRIVATE";
  maxPlayers: number;
  bots: BotDifficulty[];
}

export interface RoomStore {
  getRoomMeta(roomId: string): Promise<StoredRoomMeta | null>;
  setRoomStatus(roomId: string, status: "WAITING" | "PLAYING" | "FINISHED"): Promise<void>;
  syncPlayers(roomId: string, humanCount: number, botCount: number): Promise<void>;
  saveState(roomId: string, serialized: string): Promise<void>;
  loadState(roomId: string): Promise<string | null>;
  deleteRoom(roomId: string, gameId: string): Promise<void>;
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
}
