# System Architecture — ASCII Multiplayer Game Universe

> **This document describes the system as built, at the current commit.** Every subsystem carries a status label (`Implemented / Partial / Planned / Broken` — vocabulary in [ENGINEERING_STANDARDS.md §10.2](./docs/ENGINEERING_STANDARDS.md)). Future designs live exclusively in [ROADMAP.md](./docs/ROADMAP.md); defect evidence lives in [ARCHITECTURE_REVIEW.md](./docs/ARCHITECTURE_REVIEW.md).
>
> The previous version of this document (Vietnamese, aspirational, 894 lines) is preserved in git history prior to this commit. Its binding rules were formalized into [ENGINEERING_STANDARDS.md](./docs/ENGINEERING_STANDARDS.md); its unbuilt designs were relocated to the roadmap. No knowledge was deleted.

## 1. What this system is

A zero-cost, multi-game, browser-based multiplayer platform. All games render as ASCII art on HTML5 Canvas; all game logic runs as deterministic, fixed-point, pure-function engines behind a shared `IGameEngine` interface; all infrastructure fits one free-tier VPS behind Cloudflare Tunnel.

**Design principles** (binding rules in [ENGINEERING_STANDARDS.md](./docs/ENGINEERING_STANDARDS.md)):

- **Determinism:** no floats, no `Math.random`, no wall clocks in game logic — fixed-point math and a seeded PRNG only (§3).
- **Canvas-only rendering:** no DOM elements for game objects; sprite-cached 2D canvas with background/foreground layering.
- **Single source of truth:** every network-crossing type lives in `packages/shared-types`; every balance constant lives in `packages/game-configs` (§4, §10.3).
- **Stateless edge:** no inbound ports on the VPS; traffic arrives only via outbound Cloudflare Tunnel connections; Redis is the only shared state and runs in-memory.

## 2. Runtime topology — *Partial*

Service names below match `docker-compose.yml`. Ports and per-service details: see the [canonical service table in README.md](./README.md#services-and-ports).

```
[ Browser ]
     │  HTTPS / WSS (Cloudflare edge, port 443)
     ▼
[ Cloudflare Anycast Edge ]  ── DDoS filtering; VPS IP hidden
     │  outbound-only tunnel connections
     ▼
[ VPS: Docker bridge network "game-internal-net" — no published ports ]
     │
     ├─ cf-tunnel-1, cf-tunnel-2          (cloudflared daemons)
     │        ▼
     └─ nginx-gateway ── /            ──► home-app          (Next.js)
                     ├── /api-lobby/  ──► game-lobby        (Bun: room API + lobby WS)
                     └── /ws-connect/ ──► game workers      (Bun, one per game):
                                            game-worker-1   (Uno)
                                            game-worker-2   (Zombie Invasion)
                                            game-worker-3   (Age of Empires)
                                            game-worker-4   (StarCraft)
                              redis-state-engine (in-memory only; --save "" --appendonly no)
```

**Status: Partial.** The compose topology and tunnel design are implemented, and since Phase 0 the four worker services build from the root `Dockerfile` (one Bun image; each service runs its game via `command` — F-28 fixed). Still **Broken** in production: the gateway WS path proxies to `127.0.0.1:$port` instead of the worker containers while the client hardcodes `ws://localhost:<port>` ([F-19](./docs/ARCHITECTURE_REVIEW.md)) — gameplay works in local dev only. Fix: ROADMAP 1.5. The `home-app` Next.js image still has no build definition (ROADMAP 1.8).

**CPU pinning** (compose `cpuset`): Redis on core 0; nginx, home-app, and game-lobby on core 1; workers 1–4 on cores 2,3,2,3 — note workers 3/4 double-share cores with 1/2, a deviation from the original one-core-per-worker design (F-26).

## 3. Monorepo layout — *Implemented*

pnpm workspaces + Turborepo. Dependency direction: `apps → packages`, never app → app.

```
apps/
  home-page/                 Next.js landing site        routes: /  /about
  web-portal/                Next.js game client         routes: /  /lobby/[gameId]  /join/[roomCode]
  game-lobby/                Bun room API + lobby WS gateway
  game-servers/
    core-socket/             shared WS lifecycle + Redis state helpers (library)
    game-uno/                Uno worker           (turn-based, updates per message)
    game-zombie/             Zombie worker        (30 Hz tick loop)
    game-rts-aoe/            AoE worker           (15 Hz tick loop)
    game-rts-sc/             StarCraft worker     (15 Hz tick loop)

packages/
  shared-types/              SSOT: network payloads, RoomMetadata, IGameEngine
  game-configs/              SSOT: GlobalGameRegistry (tick rates, caps, balance)
  core-math/                 FixedPoint, seeded PRNG, Vector2(+Pool), FlowField,
                             LerpMath, IsometricMath, FNV1a hash
  lockstep-engine/           Checksum + JitterBuffer   — Implemented, consumed by nothing yet
  game-logic-uno/            \
  game-logic-zombie/          \  pure IGameEngine implementations
  game-logic-aoe/             /  (no I/O, no React, no sockets)
  game-logic-starcraft/     /
  ascii-renderer/            Canvas 2D renderer + per-game sprite caches
  ui-ascii/                  shared React ASCII UI components (AsciiBox, AsciiButton, CrtOverlay)
  eslint-config/             shared lint rules incl. the no-float/no-Math.random policy
  typescript-config/         shared strict tsconfig base

infra/
  nginx/nginx.conf           gateway routing
  scripts/load-test.ts       Broken — imports a module that doesn't exist (F-05)
```

There is no `/game/[gameId]` route in any app (the old architecture documented one; it was never built — now ROADMAP P2.4).

## 4. Room lifecycle and matchmaking — *Partial*

1. **Create** — `POST /api-lobby/api/create-room` (`apps/game-lobby/src/index.ts`): validates `gameId` against `GlobalGameRegistry`, generates a 5-char room code, writes a `RoomMetadata` hash to Redis (`room:<code>:metadata`), publishes `lobby_updates`, and returns `{roomId, workerPort, hostId}`.
2. **Browse** — `GET /api-lobby/api/rooms?gameId=…` lists PUBLIC+WAITING rooms; the `/ws-lobby` WebSocket pushes `INITIAL_ROOMS` on connect and `ROOMS_UPDATED` on pub/sub events (clients then re-fetch).
3. **Join/Play** — the client opens a WebSocket directly to the assigned worker's `/ws-connect?room=<code>&player=<id>`.

**Honest limitations (all scheduled — see ROADMAP):**

- All workers now apply JOIN synchronously in the WS `open` handler (the F-27 start deadlock is fixed interim); games auto-start at their engine thresholds — there is still **no explicit start message or lobby phase**; the room FSM with a host `START` is [FOUNDATION.md §4.1](./docs/FOUNDATION.md) (ROADMAP 1.2).
- Worker assignment is a **hardcoded `gameId → port` map** in the lobby, so every room of a game runs on one single-threaded process (F-15; dynamic Redis-registry routing is ROADMAP 2f).
- Disconnect handling (since Phase 0): the leaver is removed from game state, `players` in room metadata mirrors the live socket count, and a room's Redis keys are deleted when its last socket closes (F-34 fixed). Mid-game Uno leaves keep their seat (deferred to the Phase-1 runtime).
- Room listing runs `redis.keys()` — a full keyspace scan per request (F-17).
- `playerId` is a client-supplied query parameter; **there is no authentication** (F-11; signed guest tokens are ROADMAP P1.1).
- The lobby-page WebSocket URL default is a broken string literal, so the room browser requires `NEXT_PUBLIC_LOBBY_WS_URL` to be set (F-04) — **Broken** by default.

## 5. Game synchronization protocol — *Partial*

The wire format today is **JSON text frames** (the "12-byte binary protocol" in older docs was never implemented — ROADMAP P2.2c). Message and payload types are defined in `packages/shared-types`.

### Server → client
| Type | Sender | Meaning |
|---|---|---|
| `STATE_UPDATE` | Uno worker | Full state after each accepted input (turn-based; no tick loop) |
| `STATE_SYNC` | Zombie/AoE/SC workers | Full state broadcast every tick (30 Hz zombie, 15 Hz RTS) |
| `INITIAL_ROOMS` / `ROOMS_UPDATED` | game-lobby | Lobby room-browser feed |
| `PING` | core-socket | Keepalive (Cloudflare idle timeout is ~100 s) |
| `DESYNC_DETECTED` | defined in shared-types | **Planned** — no server emits it; the client handler is a TODO (F-08) |

### Client → server
Per-game input objects (`UnoInput`, `ZombieInput`, `AoeInput`, `ScInput`). Real-time workers overwrite `input.playerId` with the socket's identity (ownership enforcement) and run `engine.validateInput` before queueing. There is **no schema validation** of message shape (F-13; ROADMAP P1.2), and the client's PONG reply is currently broken (F-03).

### Execution models — an unresolved fork

The engines are deterministic input-reducers, built for **lockstep**; the runtime, however, is **server-authoritative full-state broadcast** — the server runs the engine and ships the whole state JSON every tick (F-16). The lockstep support machinery (`lockstep-engine`'s JitterBuffer/Checksum, `consensus.ts` in three workers, the checksum/desync payload types) exists but is consumed by nothing. Deciding between the two models is the single most important open architectural decision: **ROADMAP P2.3**.

### Interpolation — *Implemented*

The client runs a dual loop: network state updates land in prev/target refs; a 60 Hz `requestAnimationFrame` loop renders positions with fixed-point lerp (`core-math` `LerpMath`) between the last two ticks. Implemented ad-hoc per game in `apps/web-portal/app/join/[roomCode]/page.tsx` rather than via `lockstep-engine`.

## 6. Game engines — *Implemented*

All four implement `IGameEngine<TState, TInput>` (`packages/shared-types`) as pure reducers. Tick rates, player caps, map dimensions, and balance constants are declared in `packages/game-configs/src/index.ts` — **that file is the canonical source for those values; they are not restated here.**

| Game | Package | Model | Notes |
|---|---|---|---|
| Uno | `game-logic-uno` | Turn-based FSM | Deterministic Fisher–Yates shuffle from seeded PRNG |
| Zombie Invasion | `game-logic-zombie` | Real-time co-op | `FlowField` pathfinding (O(1) per zombie per tick); engine spawn cap currently disagrees with game-configs (F-20) |
| Age of Empires | `game-logic-aoe` | RTS | Isometric projection via `core-math` `IsometricMath` |
| StarCraft | `game-logic-starcraft` | RTS | 8-direction fixed-point movement |

**Determinism caveats** (F-20 + second-pass F-31/F-32/F-33; tightening scheduled ROADMAP 0.10/1.1): `FixedPoint.mul/div` route through native float multiplication before flooring; `IsometricMath` uses floats internally; per-room seeds are hardcoded constants in the workers (four of them) rather than issued per room; three of four engines mutate state in place despite the pure-reducer contract; engine singletons hold per-room state shared across all rooms; PRNG position is never serialized; no engine can read `game-configs` balance values (the registry is structurally unreachable); two hash implementations coexist (`core-math` FNV-1a is canonical per standards §3, `lockstep-engine`'s `Checksum` is a divergent approximation slated for retirement).

## 7. Data layer — *Implemented, ephemeral by design*

- **Redis is the only store**, running with persistence fully disabled (`--save "" --appendonly no`). Any Redis restart is total loss of rooms and state. This is a deliberate zero-cost/zero-disk trade-off — but note the current contradiction: real-time workers **write** state snapshots to Redis periodically yet never read them back on restart, so the snapshots protect nothing (F-09; decision scheduled as ROADMAP P0.5).
- Keys: `room:<code>:metadata` (hash, lobby-owned) and `room:<id>:state` (JSON string, worker-owned via `core-socket`); pub/sub channel `lobby_updates`.
- Authoritative live state is **in each worker's process memory** (`activeRooms` map). A worker crash loses its rooms.

## 8. Rendering — *Implemented*

`packages/ascii-renderer`: a main canvas plus an offscreen background canvas. Static terrain is drawn once to the background; `clearForeground()` restores the frame by blitting the cached background in one `drawImage` call; entities are drawn from a sprite cache of pre-rendered character glyphs (`AsciiSpriteCache.preRender` → `drawSprite`). Per-game sprite sets live in subfolders (`uno/`, `zombie/`, `aoe/`, `sc/`). Fonts are monospace (JetBrains Mono). Known client-side defect: two render paths call a nonexistent `renderer.clear()` (F-02).

## 9. Observability — *Partial*

Each worker exposes `/metrics` (Prometheus text format) via `src/telemetry.ts` (F-01 fixed — the exporter is imported and the endpoint responds). The metric set is basic (connected players; rooms/tick-latency gauges not yet wired) and `telemetry.ts` is still four duplicated copies — consolidation into the shared runtime is ROADMAP 1.2. Logging follows a single-line JSON-to-stdout convention, hand-assembled per service today.

## 10. CI/CD — *Partial*

- `.github/workflows/ci-cd.yml`: `install → typecheck → lint → test → build`, every stage real (F-21/F-22 fixed): 16 workspaces typecheck, real `next lint` in both apps, unit + golden-master suites in core-math and all four engines. Playwright E2E is quarantined until rewritten (F-23; ROADMAP 1.8).
- `.github/workflows/deploy.yml`: still **Broken by design** — on push to main, SSH to the VPS, `git reset --hard`, `docker compose down && up -d --build`; unpinned action, guaranteed downtime, no health check or rollback (F-24). Hardening is ROADMAP 1.8.
- Local dev entry points: `pnpm dev` (turbo), `start_app.sh` (launches SC worker + lobby + portal with logs/pids), `docker compose up` for the full stack. See [CONTRIBUTING.md](./CONTRIBUTING.md).

## 11. Security posture — *Broken for production use*

Summarized; evidence in the [review §3.3](./docs/ARCHITECTURE_REVIEW.md): no authentication (F-11), wildcard CORS (F-12), no message schema validation (F-13), rate limiting on one worker of four with a defective window (F-14). The edge/tunnel layer is the strong part of the posture; the application layer currently has none. Remediation is the core of ROADMAP P1.

## 12. Reading order for new contributors

1. [README.md](./README.md) — quickstart + canonical service table
2. This document — how the system fits together *today*
3. [FOUNDATION.md](./docs/FOUNDATION.md) — where it is going (the framework everything is migrating onto)
4. [ENGINEERING_STANDARDS.md](./docs/ENGINEERING_STANDARDS.md) — the rules (esp. §3 determinism, §10 docs)
5. [ROADMAP.md](./docs/ROADMAP.md) — what's being built next and why
6. `packages/shared-types` + `packages/game-configs` — the two SSOT source files
7. The README of whichever package you're touching
