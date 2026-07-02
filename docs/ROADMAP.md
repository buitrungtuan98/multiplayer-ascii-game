# Roadmap — ASCII Multiplayer Game Universe

> **This is the single source of truth for planned and in-flight work.**
> It supersedes the former `/tasks.md` and the `## 🛠️ TASKLIST` section of the old root README (both preserved in git history). Finding IDs (`F-xx`) reference the evidence in [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md). Status labels follow [ENGINEERING_STANDARDS.md](./ENGINEERING_STANDARDS.md) §10.
>
> Effort: **S** < 1 day · **M** 1–4 days · **L** 1–2+ weeks. Sized for a small team on a single free-tier VPS.

Ordering principle: **crashes first, honesty second (CI/docs), locks third (security on a public endpoint), scale last (measure before optimizing).**

---

## P0 — Stabilize (target: 1–2 weeks)

Goal: the game is playable end-to-end in dev, CI is green and honest, and regressions become visible.

### P0.1 Fix the five confirmed runtime defects

| Item | Fix | Effort | Acceptance criterion |
|---|---|---|---|
| F-01 | Import `PrometheusExporter` from `./telemetry` in all four worker `index.ts` files (or remove the calls until P1.6 wires telemetry properly). | S | WS connect/disconnect and `GET /metrics` complete without `ReferenceError` on every worker. |
| F-02 | Replace `renderer.clear()` with `clearForeground()` in the Uno/Zombie render paths (`apps/web-portal/app/join/[roomCode]/page.tsx:179,217`), or add a `clear()` alias to `AsciiRenderer`. | S | Uno and Zombie sessions render without console exceptions. |
| F-03 | The PING handler must use the `ws` closure variable, not `ws.current` (`page.tsx:77`). | S | Server receives PONG; connection survives > 100 s idle behind the tunnel. |
| F-04 | Fix the lobby WS default URL: backticks instead of single quotes, and compute it inside the effect (client-side) rather than at module scope (`app/lobby/[gameId]/page.tsx:9`). | S | Lobby room list connects with no `NEXT_PUBLIC_*` overrides in dev. |
| F-05 | Delete `infra/scripts/load-test.ts` or rewrite it against the real JSON protocol. The binary protocol it imagines is P2.2c. | S | `pnpm tsc --noEmit` (or turbo typecheck) passes repo-wide. |

### P0.2 Make CI truthful (F-21, F-22, F-23)

- Fix the malformed step at `.github/workflows/ci-cd.yml:38` (literal `\n` inside the step name).
- Pipeline stages that run only what exists: `install → typecheck → lint → test → build`. Do not call scripts that don't exist.
- Replace the `echo` lint stubs in `apps/web-portal` and `apps/home-page` with real `next lint` (align `eslint-config-next` major with Next 14, F-26).
- Add a root `typecheck` script (`turbo run typecheck`, `tsc --noEmit` per package).
- Delete committed `apps/web-portal/playwright-report/` and `test-results/`; add both to `.gitignore`.
- Quarantine the failing E2E spec (it asserts UI strings that don't exist) until P1.7 rewrites it — a red-forever test is worse than no test.
- **Acceptance:** CI passes on main, and every green stage actually executed real work.

### P0.3 Seed the test suite where it is cheapest (F-20, F-21)

The engines are pure deterministic reducers — the cheapest, highest-value test targets in the repo.

- Unit tests (`bun test` or Vitest) for `packages/core-math`: `FixedPoint` arithmetic incl. overflow edges, `PRNG` sequence stability, `FNV1a` known vectors, `FlowField` on a small grid.
- Per-engine reducer tests for each `packages/game-logic-*`: JOIN/inputs/turn rules/spawn caps.
- **Golden-master determinism tests**: same seed + same scripted input sequence → byte-identical final state hash, asserted across runs. Use `lockstep-engine`'s `Checksum` (its first real consumer) or `core-math`'s `FNV1a` — and pick **one** hash implementation, retiring the other (F-20).
- Wire `test` scripts into each package and the CI `test` stage.
- **Acceptance:** an intentional off-by-one in any engine constant fails CI.

### P0.4 Configuration hygiene (F-25)

- Populate `.env.example` with every variable the system reads: `CF_TUNNEL_TOKEN_1/2`, `REDIS_URL`, `PORT`/`WORKER_PORT`, `NEXT_PUBLIC_LOBBY_API_URL`, `NEXT_PUBLIC_LOBBY_WS_URL`.
- Document GitHub deploy secrets (`SERVER_HOST`, `SERVER_USER`, `SSH_PRIVATE_KEY`) in [CONTRIBUTING.md](../CONTRIBUTING.md).
- **Acceptance:** a new developer can go from clone to running lobby+worker+portal using only README/CONTRIBUTING and `.env.example`.

### P0.5 Resolve the state-durability contradiction (F-09, F-18)

Pick one, explicitly:

- **(a) Ephemeral by design (recommended for now):** delete the dead snapshot writes the RTS/zombie workers never read, and document "rooms do not survive restarts" as an accepted limitation in ARCHITECTURE.md; or
- **(b) Recoverable rooms:** implement Redis state reload on worker startup/first-join (the Uno worker at `game-uno/src/index.ts:47` already shows the pattern) and enable Redis AOF `everysec`.

**Acceptance:** code and ARCHITECTURE.md agree, whichever branch is chosen.

### P0.6 Dead-code disposition (F-06, F-07, F-10)

- Remove or explicitly quarantine `consensus.ts` (dead, unresolvable imports) — its design lives here as P2.3.
- Remove the duplicate export at `packages/ascii-renderer/src/index.ts:120`.
- Add a `Status:` line to `packages/lockstep-engine`'s README ("Implemented, not yet consumed") — done as part of this doc overhaul.

---

## P1 — Production-ready (target: 2–6 weeks)

Goal: a stranger on the internet can play without being able to break, impersonate, or take down the service; deploys are safe.

### P1.1 Authentication — signed guest tokens (F-11) · **M**

No accounts/database needed, fits the zero-cost constraint:

- On create/join, `game-lobby` issues a short-lived **HMAC-signed guest token** (`playerId`, `roomId`, `exp`; secret from env).
- Workers verify the signature on WS upgrade and derive identity **from the token only** — never from a query parameter.
- Room codes stay 5 chars but generation should use the full alphabet (`randomBytes(3).toString("hex").substring(0,5)` yields hex-only, ~1M combinations).
- **Acceptance:** connecting with a forged/expired token or mismatched roomId is rejected before the engine sees any input.

### P1.2 Input schema validation at the WS boundary (F-13) · **M**

- Zod (or equivalent) schema per message type, defined once alongside the types in `packages/shared-types`, enforced in `apps/game-servers/core-socket` for all workers.
- Replace every silent `catch (e) {}` with reject + structured log (rule: [ENGINEERING_STANDARDS.md](./ENGINEERING_STANDARDS.md) §6).
- **Acceptance:** malformed payloads are dropped with a logged reason; fuzz messages never reach engine `update()`.

### P1.3 Uniform rate limiting + CORS allowlist (F-12, F-14) · **S**

- Per-connection token bucket in `core-socket`, shared by all four workers; delete the zombie worker's per-tick-global counter.
- CORS origins from an env allowlist instead of `*`.

### P1.4 Fix the production WebSocket path (F-19) · **M**

- Client builds `wss://` URLs from config (`NEXT_PUBLIC_*`) and nginx paths — never `ws://localhost:{port}`.
- nginx routes by service name (`game-worker-1:8081` …), not `127.0.0.1:$port`; prefer named paths (`/ws/uno/`) over client-supplied port numbers.
- Eliminate the 4-way duplication of the port map (lobby, client, compose, nginx) — one canonical map, injected by env/config (F-26).
- **Acceptance:** a full game session works through nginx (and through the tunnel in staging) with zero localhost references.

### P1.5 Deploy hardening (F-24) · **M**

- Pin all GitHub Actions by commit SHA.
- Add `/healthz` to lobby and workers; add compose `healthcheck` blocks; deploy with `docker compose up -d --wait`.
- Build images in CI, tag by git SHA, push to a registry (GHCR free tier); the VPS pulls tags instead of `git reset --hard` + rebuilding on-box. Rollback = redeploy previous tag.
- **Acceptance:** a deliberately broken image fails the deploy without taking the previous version down.

### P1.6 Observability that works (F-01 follow-through) · **S–M**

- `/metrics` functional on every worker (rooms, players, tick latency, desyncs, heap) — the metric set from the original design.
- Keep the single-line JSON log convention; make it a shared helper instead of hand-built template strings.
- Free-tier alerting: uptime checks against `/healthz`; optional Grafana Cloud free tier for dashboards.

### P1.7 Honest E2E (F-23) · **M**

- Rewrite `apps/web-portal/e2e/lobby.spec.ts` against the real UI using `data-testid` attributes (immune to copy/language changes).
- One smoke path: home → lobby → create room → second browser joins → both receive a first `STATE_SYNC`/`STATE_UPDATE`.
- Run in CI after P0.2's pipeline is green.

### P1.8 Dependency & workspace hygiene (F-26) · **S**

- Align `lucide-react` to one major across apps; adopt pnpm `catalog:` for shared dependency versions.
- Remove fake data from the home page (hardcoded CCU counters, "ENCRYPTED SSL SESSION ACTIVE" copy) or label it as decorative.

---

## P2 — Scale (metric-gated; schedule only when P1 telemetry shows real load)

Goal: break the one-process-per-game ceiling and cut per-tick bandwidth — in the order the measurements justify.

### P2.1 Dynamic room→worker routing (F-15) · **L** · *Planned (design preserved from original architecture)*

- Workers self-register in Redis with a heartbeat TTL: `HSET active_workers <id> {gameId, addr, port, load}` + periodic refresh; crashed workers age out.
- Lobby assigns new rooms to the least-loaded eligible worker and stores `workerPort`/address in room metadata (the `RoomMetadata.workerPort` field already exists for this).
- Enables N workers per game on one host first, multi-host later. Replace `redis.keys()` with `SCAN` or a maintained index set while in this code (F-17).

### P2.2 Bandwidth reduction, in measured order (F-16) · **M–L**

1. **(a) Measure:** per-room bytes/tick and per-client egress as P1.6 metrics — decide from data, not vibes.
2. **(b) Delta sync + interest management:** send entity diffs against the last acked tick; for SC/AoE, area-of-interest filtering by viewport. This is the big win for 500-entity zombie waves and large RTS maps.
3. **(c) Binary encoding** — the original "12-byte command" design (preserved from old ARCHITECTURE.md §13.C: `[u8 cmd][u8 player][u16 unit][i32 x][i32 y]` over `Uint8Array`) becomes a real, versioned wire spec in `packages/shared-types` — **only if (b) is insufficient**.

### P2.3 The lockstep decision · **L** · *architectural fork — needs an explicit owner decision*

Today the system pays for both models and benefits from neither: engines are deterministic input-reducers (built for lockstep), but the runtime broadcasts full authoritative state (server-authoritative).

- **Option A — wire lockstep for RTS games (recommended):** clients simulate locally from batched inputs; server relays inputs only (tiny packets — this makes most of P2.2 unnecessary for RTS); `JitterBuffer`, `Checksum`, FNV-1a consensus (design preserved from old §14.A: periodic client state-hash voting, majority detects the desynced client) and the snapshot catch-up protocol (old §3.E: Redis `tick_history` list + `latest_snapshot`, fast-forward replay on reconnect) all finally earn their keep. Keep Uno/Zombie server-authoritative — they're cheap.
- **Option B — commit to server-authoritative:** keep full/delta state sync, then **delete** `lockstep-engine`, `consensus.ts`, and the checksum protocol as dead weight.

Either option is sound; the current hybrid is not.

### P2.4 Other preserved designs (from old ARCHITECTURE.md, status: Planned, unscheduled)

- **Horizontal multi-VPS scaling** (old §13.B): worker self-registration already covers the mechanism; add per-node tunnels and lobby-returned connection URLs when a second host exists.
- **Server-side input aggregation / batched broadcast** (old §14.B): relevant only under Option A of P2.3.
- **`/game/[gameId]` SEO landing pages, dynamic OG images** (old §7): product/marketing work, independent of the engine track.
- **Zero-allocation object pooling in hot loops** (old §13.A): `Vector2Pool` exists in `core-math`; enforce via review/lint only after profiling shows GC pauses — premature today.
- **Games #5+** (chess, bomberman…): the `IGameEngine` + `GlobalGameRegistry` extension path is real and works; new games should follow the workflow in [ENGINEERING_STANDARDS.md](./ENGINEERING_STANDARDS.md) §12.

---

## Decision log

| Date | Decision | Rationale |
|---|---|---|
| 2026-07-02 | Docs overhauled to as-built truth; aspirational content relocated here; Zero-Compression Directive retired in favor of the Doc–Code Sync Rule. | See [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md) §4. |
| *open* | P0.5 durability: ephemeral (a) vs recoverable (b). | Recommendation: (a) now, (b) if session length starts to matter. |
| *open* | P2.3 lockstep vs server-authoritative. | Recommendation: Option A for RTS, server-authoritative for Uno/Zombie. |
