import { serve } from "bun";
import { randomBytes, randomInt } from "crypto";
import Redis from "ioredis";
import type {
  BotDifficulty, GameRoomOptions, LeaderboardPeriod, RoomMetadata, RoomVisibility,
} from "@ascii-game/shared-types";
import { StatsKeys, normalizeStatsName, periodStamps } from "@ascii-game/shared-types";
import { ManifestRegistry, Topology, workerWsUrl } from "@ascii-game/game-configs";
import { createLogger, issueGuestToken } from "@ascii-game/server-runtime";
import { deriveChallengeSeed, validateChallenge, validateDifficulty, validateStartLevel } from "./validation";

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const PORT = parseInt(process.env.PORT || String(Topology.lobby.port), 10);
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN; // e.g. https://game.example.com (prod)
const SECRET = process.env.GUEST_TOKEN_SECRET || "dev-secret-do-not-use-in-production";
const TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

const log = createLogger("game-lobby");
if (SECRET === "dev-secret-do-not-use-in-production") {
  log.warn("GUEST_TOKEN_SECRET is unset — using the dev default. Set it in production.");
}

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
  // Surface the challenge kind (4B++ ghost-race) so the game shell can fetch the
  // day's/week's pace ghost. Parsed defensively from the stored gameOptions JSON.
  let challenge: "DAILY" | "WEEKLY" | undefined;
  try {
    const o = data.gameOptions ? JSON.parse(data.gameOptions) as { challenge?: unknown } : null;
    if (o && (o.challenge === "DAILY" || o.challenge === "WEEKLY")) challenge = o.challenge;
  } catch { /* corrupt gameOptions → no challenge */ }
  return {
    id: data.id,
    gameId: data.gameId,
    hostName: data.hostName,
    players: parseInt(data.players || "0", 10),
    maxPlayers: parseInt(data.maxPlayers || "0", 10),
    botCount: parseInt(data.botCount || "0", 10),
    status: data.status,
    visibility: data.visibility,
    ...(challenge ? { challenge } : {}),
  };
}

function json(body: unknown, req: Request, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });
}

/** Highest level this player name has unlocked (RAM checkpoint; 1 = nothing). */
async function getUnlockedLevel(gameId: string, name: string): Promise<number> {
  if (!normalizeStatsName(name)) return 1;
  const raw = await redis.get(StatsKeys.checkpoint(gameId, name));
  const level = parseInt(raw || "1", 10);
  return Number.isFinite(level) && level > 1 ? level : 1;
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

    // GET /api/game-stats — RAM play counters for every registered game (4B-2);
    // the catalogs sort by these.
    if (url.pathname === "/api/game-stats" && req.method === "GET") {
      const ids = Object.keys(ManifestRegistry);
      const counts = await redis.mget(ids.map(id => StatsKeys.plays(id)));
      return json(
        { plays: Object.fromEntries(ids.map((id, i) => [id, parseInt(counts[i] || "0", 10)])) },
        req,
      );
    }

    // GET /api/leaderboard?gameId=…&period=day|week|month — top 10 for the
    // current period window (RAM sorted sets, best score per name).
    if (url.pathname === "/api/leaderboard" && req.method === "GET") {
      const gameId = url.searchParams.get("gameId") || "";
      if (!ManifestRegistry[gameId]) return json({ error: "Invalid gameId" }, req, 400);
      const stamps = periodStamps(new Date());
      // Challenge board (4B++): the shared-seed field for today's day / this week.
      const challenge = url.searchParams.get("challenge");
      if (challenge) {
        if (challenge !== "DAILY" && challenge !== "WEEKLY") {
          return json({ error: "Invalid challenge" }, req, 400);
        }
        const stamp = challenge === "DAILY" ? stamps.day : stamps.week;
        const flat = await redis.zrevrange(StatsKeys.challenge(gameId, challenge, stamp), 0, 9, "WITHSCORES");
        const entries = [];
        for (let i = 0; i + 1 < flat.length; i += 2) {
          entries.push({ name: flat[i], score: parseInt(flat[i + 1], 10) });
        }
        return json({ gameId, challenge, stamp, entries }, req);
      }
      const period = (url.searchParams.get("period") || "day") as LeaderboardPeriod;
      if (period !== "day" && period !== "week" && period !== "month") {
        return json({ error: "Invalid period" }, req, 400);
      }
      const stamp = stamps[period];
      const flat = await redis.zrevrange(StatsKeys.leaderboard(gameId, period, stamp), 0, 9, "WITHSCORES");
      const entries = [];
      for (let i = 0; i + 1 < flat.length; i += 2) {
        entries.push({ name: flat[i], score: parseInt(flat[i + 1], 10) });
      }
      return json({ gameId, period, stamp, entries }, req);
    }

    // GET /api/replay?gameId=…&roomId=… — the recorded input log for a finished
    // room (ROADMAP 4B++). The client re-simulates it to watch the match back.
    if (url.pathname === "/api/replay" && req.method === "GET") {
      const gameId = url.searchParams.get("gameId") || "";
      const roomId = (url.searchParams.get("roomId") || "").toUpperCase();
      if (!ManifestRegistry[gameId]) return json({ error: "Invalid gameId" }, req, 400);
      if (!/^[A-Z0-9]{1,8}$/.test(roomId)) return json({ error: "Invalid roomId" }, req, 400);
      const raw = await redis.get(StatsKeys.replay(gameId, roomId));
      if (!raw) return json({ error: "Replay not found" }, req, 404);
      return new Response(raw, { headers: { ...corsHeaders(req), "Content-Type": "application/json" } });
    }

    // GET /api/challenge-ghost?gameId=…&challenge=DAILY|WEEKLY — the day's/week's
    // pace-ghost replay (ROADMAP 4B++): the top challenge RUN whose replay is still
    // live. Walk a few of the best in case the very top's replay has expired/evicted.
    if (url.pathname === "/api/challenge-ghost" && req.method === "GET") {
      const gameId = url.searchParams.get("gameId") || "";
      const challenge = url.searchParams.get("challenge") || "";
      if (!ManifestRegistry[gameId]) return json({ error: "Invalid gameId" }, req, 400);
      if (challenge !== "DAILY" && challenge !== "WEEKLY") return json({ error: "Invalid challenge" }, req, 400);
      const stamp = periodStamps(new Date())[challenge === "DAILY" ? "day" : "week"];
      const roomIds = await redis.zrevrange(StatsKeys.challengeBest(gameId, challenge, stamp), 0, 4);
      for (const roomId of roomIds) {
        const raw = await redis.get(StatsKeys.replay(gameId, roomId));
        if (raw) return new Response(raw, { headers: { ...corsHeaders(req), "Content-Type": "application/json" } });
      }
      return json({ error: "No ghost yet" }, req, 404);
    }

    // GET /api/checkpoint?gameId=…&name=… — highest level this player name
    // unlocked (RAM, TTL 30d). Drives the lobby's start-level selector.
    if (url.pathname === "/api/checkpoint" && req.method === "GET") {
      const gameId = url.searchParams.get("gameId") || "";
      const name = url.searchParams.get("name") || "";
      const manifest = ManifestRegistry[gameId];
      if (!manifest) return json({ error: "Invalid gameId" }, req, 400);
      if (!normalizeStatsName(name)) return json({ error: "Missing name" }, req, 400);
      const cap = manifest.config.checkpoint?.maxStartLevel ?? 1;
      const level = Math.min(await getUnlockedLevel(gameId, name), cap);
      return json({ gameId, level }, req);
    }

    // GET /api/rooms/:code — room lookup for the game shell (no seed, no hostId)
    const roomLookup = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,8})$/);
    if (roomLookup && req.method === "GET") {
      const data = await redis.hgetall(`room:${roomLookup[1]}:metadata`);
      if (!data || !data.gameId) return json({ error: "Room not found" }, req, 404);
      return json(publicRoomView(data), req);
    }

    // POST /api/create-room {gameId, hostName, visibility, bots?, options?}
    if (url.pathname === "/api/create-room" && req.method === "POST") {
      try {
        const payload = await req.json() as {
          gameId: string; hostName: string; visibility: RoomVisibility;
          bots?: { difficulty: BotDifficulty }[];
          options?: GameRoomOptions;
        };
        const manifest = ManifestRegistry[payload.gameId];
        if (!manifest) return json({ error: "Invalid gameId" }, req, 400);
        if (!payload.hostName?.trim()) return json({ error: "Missing hostName" }, req, 400);

        const roomCode = generateRoomCode();
        const hostId = "p_" + randomBytes(4).toString("hex");
        const workerPort = Topology.workers[payload.gameId] ?? 0;

        // Seed + signed token + wsUrl (never raw ports to clients)
        {
          const botSupport = manifest.config.botSupport;
          const bots = (payload.bots ?? []).map(b => b.difficulty).slice(0, botSupport?.maxBots ?? 0)
            .filter(d => botSupport?.profiles?.[d]);
          if ((payload.bots?.length ?? 0) > 0 && bots.length !== payload.bots!.length) {
            return json({ error: "Unsupported bot configuration" }, req, 400);
          }
          const challenge = validateChallenge(payload.options, manifest.config.supportsChallenge);
          if (!challenge.ok) return json({ error: challenge.error }, req, 400);
          let seed: number;
          let gameOptions: GameRoomOptions;
          if (challenge.challenge !== null) {
            // Challenge rooms: one seed shared by everyone playing today's/this week's
            // challenge, plus comparable-run defaults (level 1, NORMAL). Any startLevel/
            // difficulty in the payload is intentionally ignored so the field is even.
            seed = deriveChallengeSeed(challenge.challenge, new Date());
            gameOptions = { challenge: challenge.challenge };
          } else {
            const unlocked = payload.options?.startLevel !== undefined
              ? await getUnlockedLevel(payload.gameId, payload.hostName.trim())
              : 1;
            const startLevel = validateStartLevel(
              payload.options, manifest.config.checkpoint?.maxStartLevel, unlocked,
            );
            if (!startLevel.ok) return json({ error: startLevel.error }, req, 400);
            const difficulty = validateDifficulty(
              payload.options, manifest.config.supportsDifficulty,
            );
            if (!difficulty.ok) return json({ error: difficulty.error }, req, 400);
            // Merge the accepted options into one JSON field (absent when all default).
            gameOptions = {
              ...(startLevel.startLevel !== null ? { startLevel: startLevel.startLevel } : {}),
              ...(difficulty.difficulty !== null ? { difficulty: difficulty.difficulty } : {}),
            };
            seed = randomInt(1, 2147483646);
          }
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
            ...(Object.keys(gameOptions).length > 0
              ? { gameOptions: JSON.stringify(gameOptions) }
              : {}),
          });
          await redis.sadd(`rooms:index:${payload.gameId}`, roomCode);
          await redis.incr(StatsKeys.plays(payload.gameId));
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
        if (parseInt(data.players || "0", 10) >= parseInt(data.maxPlayers || "0", 10)) {
          return json({ error: "Room is full" }, req, 409);
        }
        const playerId = "p_" + randomBytes(4).toString("hex");
        const token = issueGuestToken(
          { playerId, username: payload.username.trim(), roomId: payload.roomId, exp: Date.now() + TOKEN_TTL_MS },
          SECRET,
        );
        await redis.incr(StatsKeys.plays(data.gameId));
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
