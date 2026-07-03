# Single image for the Bun services: game-lobby + the four game workers.
# docker-compose overrides `command` per service (see game-worker-* / game-lobby).
# The Next.js apps (home-app, web-portal) are NOT built by this image — home-app's
# image is still unbuilt (tracked as ROADMAP 1.8).
FROM oven/bun:1-slim

WORKDIR /app

# Workspace manifests first for layer caching
COPY package.json pnpm-workspace.yaml ./
COPY apps ./apps
COPY packages ./packages

# Bun resolves pnpm-style workspace:* protocols natively
RUN bun install

# Default: the lobby. Workers override with
#   command: ["bun", "run", "apps/game-server/src/index.ts"]  (+ GAME_ID env)
CMD ["bun", "run", "apps/game-lobby/src/index.ts"]
