// Single source of truth for every type that crosses the network or a package
// boundary (STANDARDS §4). Per-game types live under ./games/<gameId> (exported via
// package.json subpaths), zod schemas under ./schemas/<gameId>.

import type { BotDifficulty, GameRoomOptions } from "./manifest";

export interface PlayerMetadata {
  playerId: string;
  username: string;
}

export type RoomVisibility = 'PUBLIC' | 'PRIVATE';
export type RoomStatus = 'WAITING' | 'PLAYING' | 'FINISHED';

/** Public room-browser row (lobby WS + GET /api/rooms). */
export interface RoomMetadata {
  id: string;
  gameId: string;
  host: string; // intentionally blank in public listings
  hostName: string;
  visibility: RoomVisibility;
  players: number;
  maxPlayers: number;
  status: RoomStatus;
  workerPort: number;
}

/** POST /api/create-room request body. */
export interface CreateRoomPayload {
  gameId: string;
  hostName: string;
  visibility: RoomVisibility;
  bots?: { difficulty: BotDifficulty }[];
  /** Per-room options (ROADMAP 4B-1); lobby-validated against the manifest. */
  options?: GameRoomOptions;
}

/** POST /api/create-room and /api/join-room response. */
export interface RoomCredentials {
  roomId: string;
  gameId: string;
  wsUrl: string;
  token: string;
  playerId: string;
}

export * from "./manifest";
export * from "./engine";
export * from "./protocol";
export * from "./stats";
export * from "./replay";
export * from "./games/zombie-invasion";
