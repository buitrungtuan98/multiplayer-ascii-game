# System Architecture — ASCII Multiplayer Game Universe

> **This document describes the system as built, at the current commit.** Every subsystem carries a status label (`Implemented / Partial / Planned / Broken` — vocabulary in [ENGINEERING_STANDARDS.md §10.2](./docs/ENGINEERING_STANDARDS.md)). Future designs live in [ROADMAP.md](./docs/ROADMAP.md); defect evidence lives in [ARCHITECTURE_REVIEW.md](./docs/ARCHITECTURE_REVIEW.md); the foundation design this system now implements is [FOUNDATION.md](./docs/FOUNDATION.md).

## 1. What this system is

A zero-cost, multi-game, browser-based multiplayer platform. All games render as ASCII art on HTML5 Canvas; all game logic runs as deterministic, fixed-point engines behind one **generic Bun worker**; games plug in as **one package + registry lines**; all infrastructure fits one free-tier VPS behind Cloudflare Tunnel.

**Design principles** (binding rules in [ENGINEERING_STANDARDS.md](./docs/ENGINEERING_STANDARDS.md)):

- **Determinism:** no floats, no `Math.random`, no wall clocks in game logic; RNG position lives *inside* serialized state (`rngState`) and is enforced by golden-master tests with fresh-instance snapshot round-trips.
- **One declaration per game:** the `GameManifest` (config/balance/docs/sprites) is executed by the runtime, validated by the lobby, rendered by the client, and **generated into documentation** by `scripts/docgen.ts` — a CI stage fails on drift.
- **Identity is never client-supplied:** the lobby issues HMAC-signed guest tokens; workers verify them before the WebSocket upgrade; every input is re-stamped with the token identity.
- **Stateless edge:** no inbound ports on the VPS; Redis is the only shared state and runs in-memory.

## 2. Runtime topology — *Partial*

Service names match `docker-compose.yml`; ports and per-service details: [canonical service table in README.md](./README.md#services-and-ports) (generated).

```
[ Browser ]
     │ HTTPS/WSS (Cloudflare edge)
     ▼
[ Cloudflare Anycast Edge ] ── outbound-only tunnel connections
     ▼
[ VPS: Docker bridge "game-internal-net" — no published ports ]
     ├─ cf-tunnel-1/2 (cloudflared)
     └─ nginx-gateway ── /            ──► home-app  (Next.js)
                     ├── /api-lobby/  ──► game-lobby (Bun: rooms API + tokens + lobby WS)
                     └── /ws/<gameId>/──► game-worker-1..5 — ONE generic app (apps/game-server),
                                          each selecting its game via GAME_ID env
                              redis-state-engine (in-memory; --save "" --appendonly no)
```

**Status: Implemented (gateway verified; tunnel pending a real VPS).** All workers run the same image and the same code (`apps/game-server`), differing only by `GAME_ID`/`WORKER_PORT` env (F-28 fixed); service names follow ONE convention (`game-worker-<gameId>`) that `docgen --check` enforces against compose, nginx, and `Topology`. `infra/nginx/nginx.conf` is **generated** from the canonical `Topology`: `/` → home-app, `/lobby` + `/play` + `/portal-assets` → web-portal (both Next apps now have standalone Dockerfiles and compose services), `/api-lobby/` → lobby, `/ws/<gameId>/` → workers. **The full gateway path is verified**: a real-browser session (home catalog → lobby → create with bot → START → gameplay) ran through a real nginx with every WebSocket on `/api-lobby/ws-lobby` and `/ws/<gameId>/ws-connect` — no direct ports (the F-19 exit criterion). Remaining: the same run through a real Cloudflare tunnel needs the production VPS/credentials.

## 3. Monorepo layout — *Implemented*

pnpm workspaces + Turborepo. Dependency direction: `apps → packages`, never app → app. The full generated map with per-package purposes is [docs/CODEMAP.md](./docs/CODEMAP.md).

```
apps/
  home-page/            Next.js landing site (catalog rendered from the registry)
  web-portal/           Next.js game client: /lobby/[gameId] + the generic /play/[roomCode] shell
  game-lobby/           Bun rooms API: create/join/lookup, guest tokens, lobby WS
  game-server/          THE generic worker: GAME_ID env → registry → runtime

packages/
  shared-types/         SSOT for cross-boundary types; per-game types at ./games/<id>,
                        zod schemas at ./schemas/<id> (subpath exports)
  game-configs/         SSOT registry: ManifestRegistry (aggregated manifests) + Topology (ports/paths)
  game-engine-sdk/      BaseGameEngine, Entity, MovementSystem, canonical serializer, golden harness
  server-runtime/       Room FSM, tick driver, seats/bots, token auth, validated pipeline, stores, telemetry
  game-client-sdk/      InterpolationBuffer, Camera, GameSocket, sprite loader, ClientGameModule contract
  games/<gameId>/       ONE FOLDER PER GAME: manifest / engine (+bot) / client + tests + README
  game-simulator/       Headless bot-vs-bot harness (determinism/liveness gates; dev-only)
  core-math/            FixedPoint, seeded PRNG (state import/export), FlowField, FNV-1a
  ascii-renderer/       Dual-layer canvas renderer + sprite cache primitive
  ui-ascii/             Shared React ASCII UI components
  eslint-config/ typescript-config/

scripts/
  docgen.ts             Generates README tables, docs/GAMES.md, docs/CODEMAP.md, nginx.conf; --check gates CI
  new-game.ts           Scaffolds a complete game package + wires every registry anchor
```

**Adding a game** = `bun scripts/new-game.ts <id> --title … --tick …`, then fill in the types, `reduce()`, and `renderFrame()`, pin goldens, run docgen (STANDARDS §13.5).

## 4. Room lifecycle — *Implemented*

1. **Create** — `POST /api-lobby/api/create-room {gameId, hostName, visibility, bots?}`: validates against `ManifestRegistry` (including requested bot difficulties against the game's `botSupport.profiles`), generates a per-room **seed**, writes metadata + adds the room to the `rooms:index:<gameId>` set, and returns `{roomId, gameId, wsUrl, token, playerId}` — an HMAC guest token, never raw ports.
2. **Join** — `POST /api/join-room {roomId, username}` returns the same credential shape for guests; `GET /api/rooms/:code` gives the shell a public room view (no seed, no host id).
3. **Connect** — the worker verifies the token **before** the WS upgrade (signature, expiry, room match); identity comes only from the token.
4. **Lobby phase** — joins are applied immediately (`SYS_JOIN`); the roster (human + bot seats) broadcasts; the game starts **only on the host's explicit `START` frame**, and only when `minPlayersToStart` is met (the F-27 deadlock class is structurally impossible — phase transitions are runtime-driven).
5. **Play** — realtime games tick on the manifest's `tickRateHz` (bot seats are polled first, through the same validation); turn-based games apply each input immediately and snapshot to Redis (`persistence: REDIS_SNAPSHOT`), reloading on worker restart. A turn timer (`turnTimerMs`) injects `SYS_TURN_TIMEOUT`.
6. **Leave** — disconnect starts a 30 s reconnect grace; expiry injects `SYS_LEAVE` (the engine removes the player's entities/cards), metadata mirrors live counts, and a room with no humans left is garbage-collected: state + metadata keys deleted, index entry removed.

## 5. Wire protocol — *Implemented*

JSON text frames, defined in `packages/shared-types/src/protocol.ts` and zod-validated server-side (envelope + per-game input schema; every rejection is logged and counted).

| Direction | Frames |
|---|---|
| client → server | `{t:'INPUT', d}` · `{t:'START'}` · `{t:'PONG'}` |
| server → client | `{t:'STATE', tick, state}` · `{t:'ROSTER', seats, hostId, phase}` · `{t:'PHASE', phase}` · `{t:'ERROR', code, message}` · `{t:'PING'}` |

Rate limiting is a per-connection token bucket (burst 10, 5/s refill). The execution model is server-authoritative full-state broadcast; delta/interest management and the lockstep decision remain ROADMAP 2g/2h (metric-gated).

## 6. Game engines — *Implemented*

Every game extends `BaseGameEngine<TState, TInput, TBalance>` (`packages/game-engine-sdk`): the base owns seats, phase transitions, PRNG rehydration from `state.rngState`, default canonical serialization, and the validation guard; a game implements `initState / onPlayerJoin / onPlayerLeave / reduce / isGameOver` (+optional `onGameStart`, `onTurnTimeout`, `validateGameInput`). Balance arrives **only** via `RoomInitConfig.balance` from the manifest (the F-33 disconnect is structurally gone). Movement shares `MovementSystem`. Per-game specifics: [docs/GAMES.md](./docs/GAMES.md) (generated).

**Regression gate:** every game pins golden-master hashes; the harness always double-runs on fresh instances and restarts onto a fresh engine from a snapshot mid-script — hidden instance state or unserialized RNG fails the suite. The legacy engines were deleted only after tick-for-tick parity suites proved each port (see git history).

## 7. Bots and single-player — *Implemented*

Single-player is an ordinary room with bot seats ([docs/BOTS.md](./docs/BOTS.md)): `create-room` accepts `bots: [{difficulty}]` (the lobby form exposes it), bot seats join the roster at creation, count toward `minPlayersToStart`, and feed the **same** validated input pipeline as humans (PRNG per seat derived from the room seed — goldens hold with bots on or off). Realtime games poll `onTick` per tick; turn-based games drive `onTurn` via the runtime's think-delay scheduler (`ServerGameModule.currentTurnPlayerId`), with `SYS_TURN_TIMEOUT` as the backstop. Every completed title ships EASY→INSANE tiers (Uno planner, zombie/chicken wingmen, AoE 3-state RTS bot); difficulty is data in each manifest. `packages/game-simulator` provides headless determinism/liveness gates (10k-tick acceptance runs per title).

## 8. Data layer — *Implemented, policy per game*

Redis is the only store (in-memory, no persistence). Authoritative live state is in each worker's room map. Per-game `persistence` policy: `TURN_BASED` games snapshot after every update and reload on restart; realtime games are `EPHEMERAL` by design (documented limitation). Keys: `room:<id>:metadata` (hash), `room:<id>:state` (canonical JSON), `rooms:index:<gameId>` (set), pub/sub `lobby_updates`. Keys are deleted on room GC — the keyspace no longer grows unboundedly (F-34 fixed).

## 9. Rendering — *Implemented*

`packages/ascii-renderer` provides the dual-layer canvas primitive (offscreen background + sprite-cached foreground). Sprites are **data-driven** from each game's manifest (`loadSprites`), including animation frames. The generic `GameShell` (`apps/web-portal/components/GameShell.tsx`) owns the socket, tick interpolation (`InterpolationBuffer`, driven by the manifest's `tickRateHz`), a mount-once rAF loop, and input routing; each game contributes only a `ClientGameModule` (camera, background, `renderFrame`, pointer/key mapping).

## 10. Observability — *Partial*

One shared telemetry module (`server-runtime/src/telemetry.ts`) serves `/metrics` (Prometheus text: rooms, players, tick latency, rejected inputs, heap) and `/healthz` on every worker; the lobby serves `/healthz`. Logging is single-line JSON via the shared `createLogger`. Missing: alerting/dashboards (free-tier uptime checks — ROADMAP 1.8-follow-ups).

## 11. CI/CD — *Partial*

- CI (`.github/workflows/ci-cd.yml`): `install → typecheck → lint → test → build → docgen --check` — every stage real. Tests span core-math, both SDKs, the runtime (fake-socket unit + real-WS integration), every game package (behavior + goldens + bots), and the simulator gates (incl. 10k-tick determinism runs). The honest Playwright smoke (`apps/web-portal/e2e`, data-testid selectors) runs locally with `E2E_STACK=1` against the dev stack; CI wiring is a 1.8 follow-up.
- Deploys (`.github/workflows/deploy.yml`): **Implemented (F-24 fixed), pending its first real VPS run.** CI builds and pushes the three images to GHCR tagged with the git SHA (no third-party actions; the one first-party action is pinned by SHA), then raw-ssh runs `infra/scripts/deploy.sh <sha>` on the server: pin `TAG=` in `.env`, `compose pull`, `up -d --wait` gated on every service's healthcheck, record `.last-good-tag` on success, auto-rollback to it on failure (rollback logic unit-tested with a mocked docker). No git checkout or build on production hosts.

## 12. Security posture — *Implemented at the application layer*

HMAC guest tokens verified pre-upgrade (F-11); zod validation of every inbound frame (F-13); per-connection rate limiting on all workers (F-14); CORS allowlist from env (F-12); identity stamping from the token on every input; `GUEST_TOKEN_SECRET` required in production. Remaining: staging verification through the tunnel, deploy hardening (F-24).

## 13. Reading order for new contributors

1. [README.md](./README.md) — quickstart + generated catalog/service tables
2. This document — how the system fits together
3. [docs/CODEMAP.md](./docs/CODEMAP.md) — where everything lives (generated)
4. [docs/GAMES.md](./docs/GAMES.md) — per-game spec sheets (generated)
5. [ENGINEERING_STANDARDS.md](./docs/ENGINEERING_STANDARDS.md) — the rules (esp. §3, §10, §13)
6. `packages/games/zombie-invasion` — the exemplar game package
7. [ROADMAP.md](./docs/ROADMAP.md) — what's next and why
