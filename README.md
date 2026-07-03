# ASCII Multiplayer Game Universe

A zero-cost, browser-based multiplayer game platform. Four games — **Uno**, **Zombie Invasion**, **Age of Empires ASCII**, and **StarCraft ASCII** — rendered entirely as ASCII art on HTML5 Canvas, driven by deterministic fixed-point game engines behind Bun WebSocket servers, coordinated through in-memory Redis, and served from a single free-tier VPS through Cloudflare Tunnel.

> **Project status:** prototype, stabilized (ROADMAP Phase 0 complete) — all four games are playable end-to-end in local dev; the production gateway path is still broken (F-19, Phase 1). The defect inventory is in [docs/ARCHITECTURE_REVIEW.md](./docs/ARCHITECTURE_REVIEW.md) (F-01…F-42); the phased plan is [docs/ROADMAP.md](./docs/ROADMAP.md); the target framework (games #5+, single-player bots, generated docs) is [docs/FOUNDATION.md](./docs/FOUNDATION.md). Status labels in [ARCHITECTURE.md](./ARCHITECTURE.md) are authoritative.

## Architecture at a glance

```
Browser ──HTTPS/WSS──► Cloudflare Edge ──tunnel──► nginx-gateway ──► home-app (Next.js)
                                                        │           game-lobby (Bun: rooms API + lobby WS)
                                                        └─────────► game-worker-1..4 (Bun: one per game)
                                                                          │
                                                                    redis-state-engine (in-memory)
```

Full description: [ARCHITECTURE.md](./ARCHITECTURE.md).

## Game catalog

<!-- docgen:begin:game-catalog -->
| Game | id | Type | Tick | Players | Bots | Status |
|---|---|---|---|---|---|---|
| Zombie Invasion CO-OP | `zombie-invasion` | LOCKSTEP_REALTIME | 30 | 1–4 | EASY | Partial |
| Terminal UNO | `uno` | TURN_BASED | event | 2–10 | — | Partial |
| Age of Empires 1 ASCII Edition | `aoe-1` | LOCKSTEP_REALTIME | 15 | 1–8 | — | Partial |
| StarCraft ASCII Edition | `starcraft-1` | LOCKSTEP_REALTIME | 15 | 1–8 | — | Partial |
<!-- docgen:end:game-catalog -->

## Services and ports

**This table is the canonical source for service names and ports.** Other docs link here; the compose service definitions live in [`docker-compose.yml`](./docker-compose.yml).

<!-- docgen:begin:service-table -->
| Service (compose name) | Role | Port | Runtime |
|---|---|---|---|
| `home-app` | Landing site (`/`, `/about`) | 3000 | Next.js 14 |
| — (dev only) `web-portal` | Game client (`/lobby/[gameId]`, `/play/[roomCode]`) | 3001 | Next.js 14 |
| `game-lobby` | Room create/join API + lobby WebSocket | 8080 | Bun |
| `game-worker-1` | Generic worker (`GAME_ID=uno`) | 8081 | Bun |
| `game-worker-2` | Generic worker (`GAME_ID=zombie-invasion`) | 8082 | Bun |
| `game-worker-3` | Generic worker (`GAME_ID=aoe-1`) | 8083 | Bun |
| `game-worker-4` | Generic worker (`GAME_ID=starcraft-1`) | 8084 | Bun |
| `redis-state-engine` | Room metadata + state (no persistence) | 6379 | Redis (alpine) |
| `nginx-gateway` | Reverse proxy / WS routing | 80 (internal) | nginx |
| `cf-tunnel-1/2` | Cloudflare Tunnel daemons | — | cloudflared |
<!-- docgen:end:service-table -->

Game ids are the keys of `ManifestRegistry` in [`packages/game-configs/src/registry.ts`](./packages/game-configs/src/registry.ts), aggregated from each game's manifest — the canonical source for tick rates, player caps, and balance values (rendered into [docs/GAMES.md](./docs/GAMES.md) by docgen).

## Quickstart

Prerequisites: Node ≥ 18, pnpm ≥ 8, Bun, and Redis running locally (or Docker).

```bash
pnpm install
cp .env.example .env          # fill in values; see CONTRIBUTING.md

# Terminal 1 — a game worker (example: StarCraft)
cd apps/game-servers/game-rts-sc && bun run src/index.ts

# Terminal 2 — the lobby
cd apps/game-lobby && bun run src/index.ts

# Terminal 3 — the game client
cd apps/web-portal && pnpm dev            # http://localhost:3001
```

Or the full stack via containers:

```bash
docker compose up -d
```

There is also `./start_app.sh`, which launches the SC worker + lobby + portal in the background with `.log`/`.pid` files.

> **Known caveat:** the production WebSocket path through nginx/tunnel is still broken (client connects to `ws://localhost:<port>`; nginx proxies WS to itself — F-19). Gameplay works in local dev; the gateway fix is ROADMAP 1.5.

## Repository map

| Path | What it is |
|---|---|
| `apps/home-page` | Next.js landing/SEO site — [README](./apps/home-page/README.md) |
| `apps/web-portal` | Next.js game client (lobby UI, canvas game screen) — [README](./apps/web-portal/README.md) |
| `apps/game-lobby` | Bun room API + lobby WebSocket — [README](./apps/game-lobby/README.md) |
| `apps/game-servers/core-socket` | Shared WS lifecycle + Redis helpers — [README](./apps/game-servers/core-socket/README.md) |
| `apps/game-servers/game-*` | One Bun worker per game — [uno](./apps/game-servers/game-uno/README.md) · [zombie](./apps/game-servers/game-zombie/README.md) · [aoe](./apps/game-servers/game-rts-aoe/README.md) · [sc](./apps/game-servers/game-rts-sc/README.md) |
| `packages/shared-types` | **SSOT** for network payloads + `IGameEngine` — [README](./packages/shared-types/README.md) |
| `packages/game-configs` | **SSOT** for game registry/balance — [README](./packages/game-configs/README.md) |
| `packages/core-math` | Fixed-point math, seeded PRNG, FlowField, FNV-1a — [README](./packages/core-math/README.md) |
| `packages/lockstep-engine` | Checksum + JitterBuffer (not yet wired in) — [README](./packages/lockstep-engine/README.md) |
| `packages/game-logic-*` | Pure deterministic engines — [uno](./packages/game-logic-uno/README.md) · [zombie](./packages/game-logic-zombie/README.md) · [aoe](./packages/game-logic-aoe/README.md) · [starcraft](./packages/game-logic-starcraft/README.md) |
| `packages/ascii-renderer` | Canvas ASCII renderer + sprite caches — [README](./packages/ascii-renderer/README.md) |
| `packages/ui-ascii` | Shared React ASCII UI components — [README](./packages/ui-ascii/README.md) |
| `packages/eslint-config` / `typescript-config` | Shared lint (no-float policy) / tsconfig — [README](./packages/eslint-config/README.md) · [README](./packages/typescript-config/README.md) |
| `infra/` | nginx config, load-test script (currently broken — F-05) |

## Documentation

| Document | Purpose |
|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | The system as built, with per-subsystem status labels |
| [docs/ARCHITECTURE_REVIEW.md](./docs/ARCHITECTURE_REVIEW.md) | Dated assessment: findings F-01…F-26 (§3) + second-pass F-27…F-40 (§7) with evidence |
| [docs/ROADMAP.md](./docs/ROADMAP.md) | **The** tasklist: Phase 0 stabilize → Phase 1 foundation → Phase 2 games + measured scale |
| [docs/FOUNDATION.md](./docs/FOUNDATION.md) | Target architecture (Planned): game framework, generic worker, client shell, docgen doc–code mapping |
| [docs/BOTS.md](./docs/BOTS.md) | Bot/AI + single-player design (Planned): bot seats, difficulty profiles, simulator |
| [docs/designs/](./docs/designs/) | Per-game design docs — first: [chicken-invaders](./docs/designs/chicken-invaders.md) |
| [docs/ENGINEERING_STANDARDS.md](./docs/ENGINEERING_STANDARDS.md) | Binding code + documentation rules (determinism policy, README template, Doc–Code Sync Rule) |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | Dev setup, environment variables, PR workflow |

## License

MIT — see [LICENSE](./LICENSE).
