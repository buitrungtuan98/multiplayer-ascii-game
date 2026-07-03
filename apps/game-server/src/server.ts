import { serve, type ServerWebSocket } from "bun";
import type { ServerGameModule } from "@ascii-game/game-engine-sdk";
import {
  GameRuntime, type Logger, type RoomStore, type RuntimeOptions,
  createLogger, verifyGuestToken,
} from "@ascii-game/server-runtime";

interface WsData {
  roomId: string;
  playerId: string;
  username: string;
}

export interface GameServerOptions {
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  module: ServerGameModule<any, any, any>;
  port: number;
  store: RoomStore;
  secret: string;
  logger?: Logger;
  runtime?: RuntimeOptions;
}

export interface GameServerHandle {
  port: number;
  runtime: GameRuntime<never, never, never>;
  stop(): void;
}

/**
 * The Bun.serve wiring around the runtime-agnostic GameRuntime — everything the four
 * legacy workers each hand-rolled (docs/FOUNDATION.md §4.7). Auth happens BEFORE the
 * upgrade: identity comes only from the lobby-issued token (F-11).
 */
export function startGameServer(opts: GameServerOptions): GameServerHandle {
  const gameId = opts.module.manifest.config.gameId;
  const log = opts.logger ?? createLogger(`game-server:${gameId}`);
  const runtime = new GameRuntime(opts.module, opts.store, log, opts.runtime);

  const server = serve<WsData>({
    port: opts.port,
    async fetch(req, srv) {
      const url = new URL(req.url);

      if (url.pathname === "/healthz") {
        return Response.json({ ok: true, gameId });
      }
      if (url.pathname === "/metrics") {
        return new Response(runtime.telemetry.renderPrometheus(), {
          headers: { "Content-Type": "text/plain" },
        });
      }
      if (url.pathname.startsWith("/ws-connect")) {
        const roomId = url.searchParams.get("room");
        const token = url.searchParams.get("token");
        if (!roomId || !token) return new Response("Missing room or token", { status: 400 });

        const payload = verifyGuestToken(token, opts.secret, roomId);
        if (!payload) {
          log.warn("rejected WS upgrade: bad token", { roomId });
          return new Response("Invalid token", { status: 401 });
        }
        const room = await runtime.getOrCreateRoom(roomId);
        if (!room) {
          log.warn("rejected WS upgrade: unknown room", { roomId });
          return new Response("Unknown room", { status: 404 });
        }
        const upgraded = srv.upgrade(req, {
          data: { roomId, playerId: payload.playerId, username: payload.username },
        });
        if (upgraded) return undefined;
        return new Response("Upgrade failed", { status: 400 });
      }
      return new Response(`Game Worker ${gameId} Active`);
    },
    websocket: {
      open(ws: ServerWebSocket<WsData>) {
        const room = runtime.rooms.get(ws.data.roomId);
        if (!room) {
          ws.close(4404, "room disappeared");
          return;
        }
        runtime.telemetry.connectedPlayers++;
        room.join(ws.data.playerId, ws.data.username, ws);
      },
      message(ws: ServerWebSocket<WsData>, message) {
        runtime.rooms.get(ws.data.roomId)?.handleFrame(ws.data.playerId, message as string);
      },
      close(ws: ServerWebSocket<WsData>) {
        runtime.telemetry.connectedPlayers = Math.max(0, runtime.telemetry.connectedPlayers - 1);
        runtime.rooms.get(ws.data.roomId)?.disconnect(ws.data.playerId);
      },
    },
  });

  const boundPort = server.port ?? opts.port;
  log.info("worker started", { gameId, port: boundPort });
  return {
    port: boundPort,
    runtime: runtime as GameRuntime<never, never, never>,
    stop() {
      runtime.stop();
      server.stop(true);
    },
  };
}
