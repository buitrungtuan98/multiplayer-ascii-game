#!/bin/bash
# Dev convenience: lobby + one worker (zombie) + web portal, backgrounded with logs/pids.
# Full stack: docker compose up -d --build
set -e
cd "$(dirname "$0")"

echo "Starting game-lobby (8080)..."
(cd apps/game-lobby && nohup bun run src/index.ts > ../../lobby.log 2>&1 & echo $! > ../../lobby.pid)

echo "Starting zombie worker (8082)..."
(cd apps/game-server && GAME_ID=zombie-invasion nohup bun run src/index.ts > ../../worker-zombie.log 2>&1 & echo $! > ../../worker-zombie.pid)

echo "Starting web portal (3001)..."
(cd apps/web-portal && nohup pnpm dev > ../../portal.log 2>&1 & echo $! > ../../portal.pid)

echo "Ready: http://localhost:3001 (needs a local redis-server)"
