import { Topology } from "@ascii-game/game-configs";
import { RedisRoomStore, createLogger } from "@ascii-game/server-runtime";
import { ServerRegistry } from "./registry.server";
import { startGameServer } from "./server";

// Fail fast on misconfiguration with the missing name (STANDARDS §6).
const GAME_ID = process.env.GAME_ID;
if (!GAME_ID) {
  console.error(JSON.stringify({ level: "ERROR", message: "GAME_ID env is required" }));
  process.exit(1);
}
const module_ = ServerRegistry[GAME_ID];
if (!module_) {
  console.error(JSON.stringify({
    level: "ERROR",
    message: `Unknown GAME_ID "${GAME_ID}". Registered: ${Object.keys(ServerRegistry).join(", ")}`,
  }));
  process.exit(1);
}

const PORT = parseInt(process.env.WORKER_PORT || String(Topology.workers[GAME_ID] ?? 0), 10);
if (!PORT) {
  console.error(JSON.stringify({ level: "ERROR", message: `No port for "${GAME_ID}" (set WORKER_PORT or add to Topology)` }));
  process.exit(1);
}

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const SECRET = process.env.GUEST_TOKEN_SECRET || "dev-secret-do-not-use-in-production";
const log = createLogger(`game-server:${GAME_ID}`);
if (SECRET === "dev-secret-do-not-use-in-production") {
  log.warn("GUEST_TOKEN_SECRET is unset — using the dev default. Set it in production.");
}

startGameServer({
  module: module_,
  port: PORT,
  store: new RedisRoomStore(REDIS_URL),
  secret: SECRET,
  logger: log,
});
