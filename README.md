# ASCII Multiplayer Game Universe

A zero-cost, browser-based multiplayer game platform. Five titles — **Uno**, **Zombie Invasion**, **Chicken Invaders**, **Age of Empires ASCII**, and **StarCraft ASCII** (demo) — rendered entirely as ASCII art on HTML5 Canvas, driven by deterministic fixed-point game engines behind Bun WebSocket servers, coordinated through in-memory Redis, and served from a single free-tier VPS through Cloudflare Tunnel. Every title is playable multiplayer **or** single-player against server-side bots.

> **Project status:** foundation + games complete (ROADMAP Phases 0–2 title work) — every title runs on the shared framework ([docs/FOUNDATION.md](./docs/FOUNDATION.md)): one generic worker, one client shell, HMAC guest tokens, validated inputs, bot tiers EASY→INSANE for single-player, docs generated from code (`docgen --check` gates CI), and a scaffolder that shipped title #5 with zero new server code. Remaining before production: deploy-pipeline hardening (F-24) and staging verification through the tunnel — see the status blocks in [docs/ROADMAP.md](./docs/ROADMAP.md). The defect inventory is [docs/ARCHITECTURE_REVIEW.md](./docs/ARCHITECTURE_REVIEW.md) (F-01…F-42). Status labels in [ARCHITECTURE.md](./ARCHITECTURE.md) are authoritative.

## Architecture at a glance

```
Browser ──HTTPS/WSS──► Cloudflare Edge ──tunnel──► nginx-gateway ──► home-app (Next.js)
                                                        │           game-lobby (Bun: rooms API + guest tokens)
                                                        └─────────► game-worker-1..5 — ONE generic app
                                                                    (apps/game-server, selected by GAME_ID env)
                                                                          │
                                                                    redis-state-engine (in-memory)
```

Full description: [ARCHITECTURE.md](./ARCHITECTURE.md).

## Game catalog

<!-- docgen:begin:game-catalog -->
| Game | id | Type | Tick | Players | Bots | Status |
|---|---|---|---|---|---|---|
| Zombie Invasion CO-OP | `zombie-invasion` | LOCKSTEP_REALTIME | 30 | 1–4 | EASY/MEDIUM/HARD/INSANE | Implemented |
| Terminal UNO | `uno` | TURN_BASED | event | 2–10 | EASY/MEDIUM/HARD/INSANE | Implemented |
| Age of Empires 1 ASCII Edition | `aoe-1` | LOCKSTEP_REALTIME | 15 | 1–8 | EASY/MEDIUM/HARD/INSANE | Implemented |
| StarCraft ASCII Edition (Demo) | `starcraft-1` | LOCKSTEP_REALTIME | 15 | 1–8 | — | Partial |
| Chicken Invaders ASCII | `chicken-invaders` | LOCKSTEP_REALTIME | 30 | 1–4 | EASY/MEDIUM/HARD/INSANE | Implemented |
<!-- docgen:end:game-catalog -->

## Services and ports

**This table is the canonical source for service names and ports.** Other docs link here; the compose service definitions live in [`docker-compose.yml`](./docker-compose.yml).

<!-- docgen:begin:service-table -->
| Service (compose name) | Role | Port | Runtime |
|---|---|---|---|
| `home-app` | Landing site (`/`, `/about`) | 3000 | Next.js 14 |
| `web-portal` | Game client (`/lobby/[gameId]`, `/play/[roomCode]`) | 3001 | Next.js 14 |
| `game-lobby` | Room create/join API + lobby WebSocket | 8080 | Bun |
| `game-worker-uno` | Generic worker (`GAME_ID=uno`) | 8081 | Bun |
| `game-worker-zombie-invasion` | Generic worker (`GAME_ID=zombie-invasion`) | 8082 | Bun |
| `game-worker-aoe-1` | Generic worker (`GAME_ID=aoe-1`) | 8083 | Bun |
| `game-worker-starcraft-1` | Generic worker (`GAME_ID=starcraft-1`) | 8084 | Bun |
| `game-worker-chicken-invaders` | Generic worker (`GAME_ID=chicken-invaders`) | 8085 | Bun |
| `redis-state-engine` | Room metadata + state (no persistence) | 6379 | Redis (alpine) |
| `nginx-gateway` | Reverse proxy / WS routing | 80 (internal) | nginx |
| `cf-tunnel-1/2` | Cloudflare Tunnel daemons | — | cloudflared |
<!-- docgen:end:service-table -->

Game ids are the keys of `ManifestRegistry` in [`packages/game-configs/src/registry.ts`](./packages/game-configs/src/registry.ts), aggregated from each game's manifest — the canonical source for tick rates, player caps, and balance values (rendered into [docs/GAMES.md](./docs/GAMES.md) by docgen).

## Quickstart

Prerequisites: Node ≥ 18, pnpm ≥ 8, Bun, and Redis running locally (or Docker).

```bash
pnpm install
cp .env.example .env          # all vars optional in dev; see CONTRIBUTING.md

# Terminal 1 — a game worker (any game: set GAME_ID)
cd apps/game-server && GAME_ID=zombie-invasion bun run src/index.ts

# Terminal 2 — the lobby (issues rooms + guest tokens)
cd apps/game-lobby && bun run src/index.ts

# Terminal 3 — the game client
cd apps/web-portal && pnpm dev            # http://localhost:3001/lobby/zombie-invasion
```

Or the full stack via containers:

```bash
docker compose up -d
```

There is also `./start_app.sh`, which launches the zombie worker + lobby + portal in the background with `.log`/`.pid` files.

> **Deployment status:** the gateway path is generated from the canonical topology and **verified end-to-end through a real nginx** (browser session with all WebSockets on `/api-lobby` and `/ws/<gameId>/` — no direct ports); the deploy pipeline is hardened (F-24 fixed: GHCR images by git SHA, health-gated rollout, auto-rollback). Still pending: the first run on the real VPS + Cloudflare tunnel — see the 1.8 status in [docs/ROADMAP.md](./docs/ROADMAP.md).

## Repository map

The full, per-package map is **generated**: [docs/CODEMAP.md](./docs/CODEMAP.md). The short version:

| Path | What it is |
|---|---|
| `apps/home-page` | Next.js landing site; catalog rendered from the registry — [README](./apps/home-page/README.md) |
| `apps/web-portal` | Next.js game client: `/lobby/[gameId]` + the generic `/play/[roomCode]` shell — [README](./apps/web-portal/README.md) |
| `apps/game-lobby` | Bun rooms API: create/join/lookup, guest tokens, lobby WS — [README](./apps/game-lobby/README.md) |
| `apps/game-server` | **THE** generic worker: `GAME_ID` env → registry → runtime — [README](./apps/game-server/README.md) |
| `packages/shared-types` | **SSOT** for cross-boundary types; per-game types/schemas as subpath exports — [README](./packages/shared-types/README.md) |
| `packages/game-configs` | **SSOT** registry: `ManifestRegistry` + `Topology` (ports/paths) — [README](./packages/game-configs/README.md) |
| `packages/game-engine-sdk` | `BaseGameEngine`, `MovementSystem`, canonical serializer, golden harness — [README](./packages/game-engine-sdk/README.md) |
| `packages/server-runtime` | Room FSM, tick driver, seats/bots, token auth, validated pipeline, stores — [README](./packages/server-runtime/README.md) |
| `packages/game-client-sdk` | `InterpolationBuffer`, `Camera`, `GameSocket`, sprite loader — [README](./packages/game-client-sdk/README.md) |
| `packages/games/<gameId>` | **One folder per game**: manifest / engine (+bot) / client + tests + README |
| `packages/game-simulator` | Headless bot-vs-bot determinism/liveness gates (dev-only) — [README](./packages/game-simulator/README.md) |
| `packages/core-math` | Fixed-point math, seeded PRNG, FlowField, FNV-1a — [README](./packages/core-math/README.md) |
| `packages/ascii-renderer` | Dual-layer canvas renderer + sprite cache primitive — [README](./packages/ascii-renderer/README.md) |
| `packages/ui-ascii` | Shared React ASCII UI components — [README](./packages/ui-ascii/README.md) |
| `packages/eslint-config` / `typescript-config` | Shared lint (no-float policy) / tsconfig — [README](./packages/eslint-config/README.md) · [README](./packages/typescript-config/README.md) |
| `scripts/` | `docgen.ts` (generated docs + `--check` CI gate) · `new-game.ts` (scaffolder) |
| `infra/nginx` | **Generated** gateway config (do not hand-edit; run `bun scripts/docgen.ts`) |

## Documentation

| Document | Purpose |
|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | The system as built, with per-subsystem status labels |
| [docs/ARCHITECTURE_REVIEW.md](./docs/ARCHITECTURE_REVIEW.md) | Dated assessment: findings F-01…F-26 (§3) + second-pass F-27…F-40 (§7) with evidence |
| [docs/ROADMAP.md](./docs/ROADMAP.md) | **The** tasklist: Phase 0 stabilize (done) → Phase 1 foundation (done) → Phase 2 games + measured scale |
| [docs/GAMES.md](./docs/GAMES.md) · [docs/CODEMAP.md](./docs/CODEMAP.md) | **Generated** per-game spec sheets and repo map (`bun scripts/docgen.ts`) |
| [docs/FOUNDATION.md](./docs/FOUNDATION.md) | The framework design Phase 1 implemented: game packages, generic worker, client shell, docgen doc–code mapping |
| [docs/BOTS.md](./docs/BOTS.md) | Bot/AI + single-player design (implemented as framework): bot seats, difficulty profiles, simulator |
| [docs/designs/](./docs/designs/) | Per-game design docs — first: [chicken-invaders](./docs/designs/chicken-invaders.md) |
| [docs/ENGINEERING_STANDARDS.md](./docs/ENGINEERING_STANDARDS.md) | Binding code + documentation rules (determinism policy, README template, Doc–Code Sync Rule) |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | Dev setup, environment variables, PR workflow |

## License

MIT — see [LICENSE](./LICENSE).
