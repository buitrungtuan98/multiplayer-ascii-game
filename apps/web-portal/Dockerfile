# web-portal (game client) production image (ROADMAP 1.8 — the portal finally
# exists in the production topology: nginx routes /lobby, /play, /portal-assets here).
# Build from the REPO ROOT (workspace context):  docker build -f apps/web-portal/Dockerfile .

FROM node:20-slim AS builder
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-workspace.yaml ./
COPY apps ./apps
COPY packages ./packages
RUN pnpm install --frozen-lockfile=false
# No NEXT_PUBLIC_* at build time on purpose: in production the client derives the
# lobby URL from window.location (/api-lobby behind the gateway).
RUN pnpm --filter web-portal build

FROM node:20-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
# Next standalone binds to $HOSTNAME, and Docker sets HOSTNAME=<container-id>,
# so without this the server binds the container IP only and the localhost
# healthcheck can never pass (verified live: first arm64 deploy).
ENV HOSTNAME=0.0.0.0
COPY --from=builder /repo/apps/web-portal/.next/standalone ./
COPY --from=builder /repo/apps/web-portal/.next/static ./apps/web-portal/.next/static
EXPOSE 3001
CMD ["node", "apps/web-portal/server.js"]
