# home-app production image (ROADMAP 1.8 — the "unbuilt image" gap).
# Build from the REPO ROOT (workspace context):  docker build -f apps/home-page/Dockerfile .

FROM node:20-slim AS builder
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-workspace.yaml ./
COPY apps ./apps
COPY packages ./packages
RUN pnpm install --frozen-lockfile=false
RUN pnpm --filter home-page build

FROM node:20-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
# Next standalone binds to $HOSTNAME (Docker sets it to the container id) —
# pin 0.0.0.0 or the localhost healthcheck can never pass.
ENV HOSTNAME=0.0.0.0
# next.config output:'standalone' + outputFileTracingRoot=repo root ⇒ the bundle
# keeps the monorepo layout: server.js lives at apps/home-page/server.js.
COPY --from=builder /repo/apps/home-page/.next/standalone ./
COPY --from=builder /repo/apps/home-page/.next/static ./apps/home-page/.next/static
EXPOSE 3000
CMD ["node", "apps/home-page/server.js"]
