import { serve } from "bun";
import { randomBytes, randomInt } from "crypto";
import Redis from "ioredis";
import type { BotDifficulty, GameManifest, RoomMetadata, RoomVisibility } from "@ascii-game/shared-types";
import { GlobalGameRegistry, Topology, workerWsUrl } from "@ascii-game/game-configs";
import { createLogger, issueGuestToken } from "@ascii-game/server-runtime";
import { manifest as zombieManifest } from "@ascii-game/game-zombie-invasion/manifest";

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const PORT = parseInt(process.env.PORT || String(Topology.lobby.port), 10);
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN; // e.g. https://game.example.com (prod)
const SECRET = process.env.GUEST_TOKEN_SECRET || "dev-secret-do-not-use-in-production";
const TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

const log = createLogger("game-lobby");
if (SECRET === "dev-secret-do-not-use-in-production") {
  log.warn("GUEST_TOKEN_SECRET is unset — using the dev default. Set it in production.");
}

// Games already migrated to the new stack (token auth + generic worker). Grows as
// games port; the legacy branch below dies with the last migration (FOUNDATION §8).
/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
const NewStackManifests: Record<string, GameManifest<any>> = {
  "zombie-invasion": zombieManifest,
};

const redis = new Redis(REDIS_URL);
const pubClient = new Redis(REDIS_URL);
const subClient = new Redis(REDIS_URL);

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
const connectedSockets = new Set<any>();

function generateRoomCode(): string {
  return randomBytes(3).toString("hex").toUpperCase().substring(0, 5);
}

subClient.subscribe("lobby_updates", (err) => {
  if (err) log.error("failed to subscribe to lobby_updates", { error: String(err) });
});
subClient.on("message", (channel) => {
  if (channel === "lobby_updates") {
    const payload = JSON.stringify({ type: "ROOMS_UPDATED" });
    for (const ws of connectedSockets) ws.send(payload);
  }
});

// CORS allowlist from env (STANDARDS §8); dev defaults cover the two Next apps.
const CORS_ORIGINS = (process.env.CORS_ORIGINS || "http://localhost:3000,http://localhost:3001")
  .split(",").map(s => s.trim()).filter(Boolean);

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin");
  if (!origin || !CORS_ORIGINS.includes(origin)) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

/** Room listing via the index set — never redis.keys() (F-17). */
async function getPublicRooms(gameId: string): Promise<RoomMetadata[]> {
  const ids = await redis.smembers(`rooms:index:${gameId}`);
  const rooms: RoomMetadata[] = [];
  for (const id of ids) {
    const data = await redis.hgetall(`room:${id}:metadata`);
    if (!data || !data.gameId) {
      await redis.srem(`rooms:index:${gameId}`, id); // lazily drop stale members
      continue;
    }
    if (data.visibility === "PUBLIC" && data.status === "WAITING") {
      rooms.push({
        id: data.id,
        gameId: data.gameId,
        host: "", // host identity is not public information
        hostName: data.hostName,
        visibility: data.visibility as RoomVisibility,
        players: parseInt(data.players || "0", 10),
        maxPlayers: parseInt(data.maxPlayers || "0", 10),
        status: data.status as RoomMetadata["status"],
        workerPort: parseInt(data.workerPort || "0", 10),
      });
    }
  }
  return rooms;
}

function publicRoomView(data: Record<string, string>) {
  return {
    id: data.id,
    gameId: data.gameId,
    hostName: data.hostName,
    players: parseInt(data.players || "0", 10),
    maxPlayers: parseInt(data.maxPlayers || "0", 10),
    botCount: parseInt(data.botCount || "0", 10),
    status: data.status,
    visibility: data.visibility,
  };
}

function json(body: unknown, req: Request, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });
}

serve<{ gameId: string | null }>({
  port: PORT,
  async fetch(req, server) {
    const url = new URL(req.url);

    if (req.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders(req) });
    }
    if (url.pathname === "/healthz") {
      return json({ ok: true }, req);
    }
    if (url.pathname === "/ws-lobby") {
      const gameId = url.searchParams.get("gameId");
      const upgraded = server.upgrade(req, { data: { gameId } });
      if (!upgraded) return new Response("Upgrade failed", { status: 400 });
      return;
    }

    // GET /api/rooms?gameId=…  — public room browser
    if (url.pathname === "/api/rooms" && req.method === "GET") {
      const gameId = url.searchParams.get("gameId");
      if (!gameId) return json({ error: "Missing gameId" }, req, 400);
      return json(await getPublicRooms(gameId), req);
    }

    // GET /api/rooms/:code — room lookup for the game shell (no seed, no hostId)
    const roomLookup = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,8})$/);
    if (roomLookup && req.method === "GET") {
      const data = await redis.hgetall(`room:${roomLookup[1]}:metadata`);
      if (!data || !data.gameId) return json({ error: "Room not found" }, req, 404);
      return json(publicRoomView(data), req);
    }

    // POST /api/create-room {gameId, hostName, visibility, bots?}
    if (url.pathname === "/api/create-room" && req.method === "POST") {
      try {
        const payload = await req.json() as {
          gameId: string; hostName: string; visibility: RoomVisibility;
          bots?: { difficulty: BotDifficulty }[];
        };
        const manifest = NewStackManifests[payload.gameId];
        const legacyConfig = GlobalGameRegistry[payload.gameId];
        if (!manifest && !legacyConfig) return json({ error: "Invalid gameId" }, req, 400);
        if (!payload.hostName?.trim()) return json({ error: "Missing hostName" }, req, 400);

        const roomCode = generateRoomCode();
        const hostId = "p_" + randomBytes(4).toString("hex");
        const workerPort = Topology.workers[payload.gameId] ?? 0;

        if (manifest) {
          // New stack: seed + signed token + wsUrl (never raw ports to clients)
          const botSupport = manifest.config.botSupport;
          const bots = (payload.bots ?? []).map(b => b.difficulty).slice(0, botSupport?.maxBots ?? 0)
            .filter(d => botSupport?.profiles?.[d]);
          if ((payload.bots?.length ?? 0) > 0 && bots.length !== payload.bots!.length) {
            return json({ error: "Unsupported bot configuration" }, req, 400);
          }
          const seed = randomInt(1, 2147483646);
          await redis.hset(`room:${roomCode}:metadata`, {
            id: roomCode,
            gameId: payload.gameId,
            host: hostId,
            hostName: payload.hostName.trim(),
            visibility: payload.visibility === "PRIVATE" ? "PRIVATE" : "PUBLIC",
            players: String(1 + bots.length),
            botCount: String(bots.length),
            maxPlayers: String(manifest.config.maxPlayers),
            status: "WAITING",
            workerPort: String(workerPort),
            seed: String(seed),
            bots: JSON.stringify(bots),
          });
          await redis.sadd(`rooms:index:${payload.gameId}`, roomCode);
          await pubClient.publish("lobby_updates", "update");

          const token = issueGuestToken(
            { playerId: hostId, username: payload.hostName.trim(), roomId: roomCode, exp: Date.now() + TOKEN_TTL_MS },
            SECRET,
          );
          return json({
            roomId: roomCode,
            gameId: payload.gameId,
            wsUrl: workerWsUrl(payload.gameId, PUBLIC_ORIGIN),
            token,
            playerId: hostId,
          }, req);
        }

        // Legacy stack (games not yet ported): old contract, plus the index set.
        await redis.hset(`room:${roomCode}:metadata`, {
          id: roomCode,
          gameId: payload.gameId,
          host: hostId,
          hostName: payload.hostName.trim(),
          visibility: payload.visibility === "PRIVATE" ? "PRIVATE" : "PUBLIC",
          players: "1",
          maxPlayers: String(legacyConfig.maxPlayers),
          status: "WAITING",
          workerPort: String(workerPort),
        });
        await redis.sadd(`rooms:index:${payload.gameId}`, roomCode);
        await pubClient.publish("lobby_updates", "update");
        return json({ roomId: roomCode, workerPort, hostId }, req);
      } catch (err) {
        log.error("create-room failed", { error: String(err) });
        return json({ error: "Invalid payload" }, req, 400);
      }
    }

    // POST /api/join-room {roomId, username} — token for non-host joiners (new stack)
    if (url.pathname === "/api/join-room" && req.method === "POST") {
      try {
        const payload = await req.json() as { roomId: string; username: string };
        if (!payload.roomId || !payload.username?.trim()) return json({ error: "Missing roomId or username" }, req, 400);
        const data = await redis.hgetall(`room:${payload.roomId}:metadata`);
        if (!data || !data.gameId) return json({ error: "Room not found" }, req, 404);
        if (!NewStackManifests[data.gameId]) return json({ error: "Room is on the legacy stack" }, req, 400);
        if (parseInt(data.players || "0", 10) >= parseInt(data.maxPlayers || "0", 10)) {
          return json({ error: "Room is full" }, req, 409);
        }
        const playerId = "p_" + randomBytes(4).toString("hex");
        const token = issueGuestToken(
          { playerId, username: payload.username.trim(), roomId: payload.roomId, exp: Date.now() + TOKEN_TTL_MS },
          SECRET,
        );
        return json({
          roomId: payload.roomId,
          gameId: data.gameId,
          wsUrl: workerWsUrl(data.gameId, PUBLIC_ORIGIN),
          token,
          playerId,
        }, req);
      } catch (err) {
        log.error("join-room failed", { error: String(err) });
        return json({ error: "Invalid payload" }, req, 400);
      }
    }

    return json({ error: "Not Found" }, req, 404);
  },
  websocket: {
    open(ws) {
      connectedSockets.add(ws);
      const data = ws.data;
      if (data.gameId) {
        getPublicRooms(data.gameId)
          .then(rooms => ws.send(JSON.stringify({ type: "INITIAL_ROOMS", rooms })))
          .catch(e => log.error("initial rooms failed", { error: String(e) }));
      }
    },
    message() {
      // The lobby socket is broadcast-only.
    },
    close(ws) {
      connectedSockets.delete(ws);
    },
  },
});

log.info("lobby started", { port: PORT });
