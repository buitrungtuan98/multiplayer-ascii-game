# Architecture Review — ASCII Multiplayer Game Universe

| | |
|---|---|
| **Date** | 2026-07-02 |
| **Scope** | Entire repository at commit `e798d3b` (branch `claude/architecture-review-standards-1qj026`) |
| **Type** | Point-in-time assessment. This document is a snapshot and is **not** maintained as code evolves — see [ROADMAP.md](./ROADMAP.md) for the living plan and [ARCHITECTURE.md](../ARCHITECTURE.md) for the living system description. |

## 1. Executive summary

The project is an ambitious, well-conceived design — a zero-cost, stateless, multi-game ASCII platform with deterministic game engines, a clean monorepo layout, and a sensible edge-to-core network topology. The **design documents describe a system that is roughly one production-hardening phase ahead of the code**. The codebase was built in a rapid linear push (Phases 1–12 in the git history), and several features were documented and marked "Done" before they were wired in, finished, or in some cases started.

The most important conclusions:

1. **The system does not currently run correctly.** Five confirmed runtime defects (F-01…F-05) crash or silently disable core paths: every game worker throws `ReferenceError` on WebSocket open/close and on `/metrics`; the Uno and Zombie client render loops crash on a nonexistent method; keepalive PONGs are never sent; the lobby WebSocket URL is a broken literal in its default configuration.
2. **CI has never been able to pass.** The pipeline invokes `pnpm test` but no `test` script exists anywhere in the workspace, and the workflow file itself contains a malformed step (F-21). There are zero unit tests despite the engines being pure, deterministic functions — the cheapest possible code to test.
3. **The service is unauthenticated.** Player identity is a client-supplied query-string value; anyone can connect to any room as any player (F-11). CORS is wildcard, inbound messages are not schema-validated, and rate limiting exists in only one of four workers — with a broken window (F-12…F-14).
4. **The scalability story exists on paper only.** The documented dynamic Redis-registry routing was never built; the lobby hardcodes one port per game, pinning *every* room of a game to a single process (F-15). State is broadcast as full JSON every tick (F-16), and workers cannot recover rooms after a restart despite writing snapshots (F-09).
5. **The documentation actively misleads.** The root README marks ~18 items "[Done]" of which at least 6 are broken, unwired, or absent; ARCHITECTURE.md omits three shipped workspaces and embeds a docker-compose that contradicts the real one.

None of this is unusual for a rapid prototype, and the underlying architecture is sound. The remediation plan in [ROADMAP.md](./ROADMAP.md) is ordered: **crashes first, honesty second (CI/docs), locks third (security), scale last (measured, not speculative)**.

## 2. What is genuinely good

Credit where due — these are solid foundations worth protecting:

- **Deterministic engine design.** All four game engines implement a shared `IGameEngine<TState, TInput>` interface (`packages/shared-types`) as pure reducers over fixed-point state with a seeded PRNG. This is the correct architecture for lockstep and makes golden-master testing trivial once tests exist.
- **Monorepo discipline.** Clean pnpm/Turborepo split between `apps/` and `packages/`; game logic packages contain no I/O, no React, no sockets. Dependency direction is respected.
- **The "No Float" constitution.** An enforced ESLint policy (`packages/eslint-config`) banning `Math.random`/trig in game logic is rare discipline and directly serves the determinism goal.
- **Edge topology.** Cloudflare Tunnel → nginx → internal Docker bridge with zero published ports is a genuinely good zero-cost DDoS posture.
- **Canvas renderer approach.** Sprite pre-render to offscreen canvas + background/foreground layering is the right call for ASCII rendering at 60 Hz.

## 3. Findings register

Severity: **Critical** = crashes, security exposure, or data loss in the primary path. **High** = materially blocks production or misleads engineering decisions. **Medium** = degrades quality/operability. **Low** = hygiene.

### 3.1 Runtime defects (the system as shipped does not run)

| ID | Sev | Finding | Evidence |
|----|-----|---------|----------|
| **F-01** | Critical | `PrometheusExporter` is referenced but never imported in all four game workers → `ReferenceError` on every WS `open`/`close` and on `/metrics`. The entire "Stateless Prometheus Telemetry" feature (marked Done) is non-functional; worse, it breaks connection handling. Only the dead `consensus.ts` files import it. | `apps/game-servers/game-uno/src/index.ts:18,41,83` · `game-zombie/src/index.ts:40,58,95` · `game-rts-aoe/src/index.ts:37,55,82` · `game-rts-sc/src/index.ts:37,55,82` |
| **F-02** | Critical | Client calls `renderer.clear()`, which does not exist on `AsciiRenderer` (only `clearForeground()` :77 and `clearBackground()` :96) → uncaught exception in the Uno and Zombie render loops. | `apps/web-portal/app/join/[roomCode]/page.tsx:179,217` · `packages/ascii-renderer/src/index.ts:44-114` |
| **F-03** | Critical | Client PING handler calls `ws.current?.send(...)` but `ws` is a plain `const WebSocket` (line 69), not a ref — `ws.current` is `undefined` and the optional chain silently no-ops. PONG is never sent, so the keepalive designed to survive Cloudflare's ~100 s idle timeout is dead. | `apps/web-portal/app/join/[roomCode]/page.tsx:69,76-79` |
| **F-04** | Critical | The lobby WebSocket URL default is a **single-quoted** string: `'wss://${window.location.host}/api-lobby/ws'`. The `${...}` is never interpolated — without `NEXT_PUBLIC_LOBBY_WS_URL` set, the client dials a literal garbage URL and the lobby room browser never connects. | `apps/web-portal/app/lobby/[gameId]/page.tsx:9` |
| **F-05** | High | `infra/scripts/load-test.ts` imports `BinaryEncoder` from `packages/core-math/src/BinaryEncoder` — the file does not exist. The "12-byte binary protocol" (marked Done in README and described in ARCHITECTURE.md §13.C) is not implemented anywhere; all traffic is JSON. The load-test tool cannot run. | `infra/scripts/load-test.ts:2` |

### 3.2 Dead and unwired subsystems (documented as Done)

| ID | Sev | Finding | Evidence |
|----|-----|---------|----------|
| **F-06** | High | `ConsensusManager` ("Active Desync Consensus", marked Done) is dead code: present in three workers, imported by none of their entry points. It also imports from bare `"shared-types"` instead of `"@ascii-game/shared-types"`, which would not resolve even if wired. | `apps/game-servers/{game-zombie,game-rts-aoe,game-rts-sc}/src/consensus.ts:1` |
| **F-07** | High | `JitterBuffer` and `Checksum` (`packages/lockstep-engine`) are consumed by no client or server. The client does ad-hoc lerp with its own timers; `getLerpTargets` returns a hardcoded `ratio: 500`. "Jitter Buffer 60FPS" is marked Done. | `packages/lockstep-engine/src/index.ts:40` · `apps/web-portal/app/join/[roomCode]/page.tsx:219-220` |
| **F-08** | High | The client `DESYNC_DETECTED` handler is a `// TODO` — the "State Snapshot Catch-up & Reconnect Protocol" (marked Done) has no client-side implementation. | `apps/web-portal/app/join/[roomCode]/page.tsx:80-84` |
| **F-09** | High | Zombie/AoE/SC workers write state snapshots to Redis every 15–30 ticks but **never read them back** — on worker restart, all live rooms are irrecoverably lost, directly contradicting the constitution's "worker must be able to pull state from Redis after crash" rule (old ARCHITECTURE.md §12.C). Only the Uno worker reads Redis on connect. | write: `game-rts-sc/src/index.ts:26-28`, `game-zombie/src/index.ts:29-31` · read (uno only): `game-uno/src/index.ts:47` |
| **F-10** | Low | Duplicate export line in the renderer barrel. | `packages/ascii-renderer/src/index.ts:119-120` |

### 3.3 Security (service is internet-exposed via tunnel)

| ID | Sev | Finding | Evidence |
|----|-----|---------|----------|
| **F-11** | Critical | **No authentication.** Identity is the `player` query-string parameter on the WS upgrade; there are no tokens, sessions, or signatures anywhere (no auth-related dependency exists in the workspace). Anyone who knows/guesses a 5-char room code can join as any player, including the host. | `apps/game-servers/game-rts-sc/src/index.ts:43-47` (pattern repeated in all workers) · `apps/game-lobby/src/index.ts:119,138` (hostId returned in an unauthenticated response) |
| **F-12** | High | CORS is `Access-Control-Allow-Origin: *` on all lobby endpoints. | `apps/game-lobby/src/index.ts:65,73` |
| **F-13** | High | No schema validation of inbound WS messages: `JSON.parse` result is cast straight to the input type; parse errors are swallowed by empty `catch (e) {}` blocks. Malformed or hostile payloads reach engine code unlogged. | `game-rts-sc/src/index.ts:69-79` · `game-zombie/src/index.ts:72-92` · `game-rts-aoe/src/index.ts` (same pattern) |
| **F-14** | High | Rate limiting exists **only** in the zombie worker, and its counter map is cleared globally once per tick from the game loop — since the loop only runs while a room is `PLAYING`, and the clear is global rather than per-player-windowed, the limit behaves incorrectly; the other three workers have none. "Server-side Rate Limiting & Anti-Cheat" is marked Done. Positive note: all real-time workers do force `input.playerId` from the socket (ownership check). | `game-zombie/src/index.ts:25,79-84` |

### 3.4 Scalability and correctness

| ID | Sev | Finding | Evidence |
|----|-----|---------|----------|
| **F-15** | High | Room→worker routing is a hardcoded `gameId → port` map in the lobby (comment admits "hard-coded port for mock testing"). Every room of a given game lands on **one** single-threaded process pinned to one core. The documented "Dynamic Room Routing / worker self-registration via Redis" (old ARCHITECTURE.md §10.B, §13.B; marked Done as "Smart Matchmaking") was never implemented. | `apps/game-lobby/src/index.ts:112-116` |
| **F-16** | High | Full game state is serialized to JSON and broadcast to every client on every tick (15–30 Hz). No deltas, no interest management, no binary encoding. With the zombie cap (500 entities) or SC's 120000×120000 fixed-point map this is the dominant bandwidth/CPU cost and grows O(entities × clients × tickrate). | `game-rts-sc/src/index.ts:24` · `game-zombie/src/index.ts:27` · `game-uno/src/index.ts:63,75` |
| **F-17** | High | `getPublicRooms` runs `redis.keys("room:*:metadata")` — a blocking full-keyspace scan — plus one `HGETALL` per key, on **every** room-list request and every lobby WS connect. | `apps/game-lobby/src/index.ts:34-54,154` |
| **F-18** | Medium | Redis runs with `--save "" --appendonly no` (intentional "zero-database") — combined with F-09 this means any Redis or worker restart is total state loss. The trade-off is defensible for this project but was undocumented as a limitation anywhere user-facing. | `docker-compose.yml:115` |
| **F-19** | Critical | The production WebSocket path is broken end-to-end: the client hardcodes `ws://localhost:{port}` (works only on a dev machine), while nginx's `/ws-connect/(?<port>)` route proxies to `http://127.0.0.1:$port` — but workers are separate containers on the bridge network, so nginx would dial itself. Nobody can play through the tunnel/gateway as configured. | `apps/web-portal/app/join/[roomCode]/page.tsx:68` · `infra/nginx/nginx.conf:27-33` |
| **F-20** | Medium | Determinism guarantees are weaker than documented: `FixedPoint.mul`/`div` compute via native float multiply then `Math.floor` (overflow past 2^53 and float rounding can diverge); `IsometricMath` round-trips through floats; two different hash implementations coexist (`core-math/FNV1a` — correct `Math.imul` FNV-1a — vs `lockstep-engine` `Checksum.hashBuffer`, a shift-add approximation); game seeds are hardcoded constants per worker (777/1234/12345) rather than issued per room; zombie engine caps entities at 500 while `game-configs` declares `maxZombiesCount: 5000`; "start playing" thresholds are inconsistent (SC/zombie start with 1 player, Uno requires 2). | `packages/core-math/src/index.ts` (FixedPoint, IsometricMath) · `packages/lockstep-engine/src/index.ts:21-35` · `game-rts-sc/src/index.ts:61` · `packages/game-logic-zombie/src/index.ts:58` vs `packages/game-configs/src/index.ts:45` |

### 3.5 CI/CD and tooling

| ID | Sev | Finding | Evidence |
|----|-----|---------|----------|
| **F-21** | High | CI is permanently red and partially malformed: it runs `pnpm test` but **no `test` script exists in any package.json in the workspace** and there are zero unit-test files; line 38 contains a literal `\n` inside the step name (`- name: Run E2E Tests (Playwright)\n      run: ...`), which is not a valid step definition. | `.github/workflows/ci-cd.yml:36-38` · root `package.json` scripts: `build/dev/lint/clean` only |
| **F-22** | High | Both Next.js apps stub linting with `"lint": "echo 'skipping next lint for now'"`, so `turbo run lint` passes vacuously for the two largest apps. Root devDependency `eslint-config-next@^16.2.9` targets Next 16 while the apps run Next 14.2.3. | `apps/web-portal/package.json:9` · `apps/home-page/package.json:9` · root `package.json` |
| **F-23** | Medium | The only E2E spec asserts English UI strings (`LOBBY: Age of Empires…`, `CREATE PUBLIC ROOM`, a name-input placeholder) that do not exist — the real UI renders Vietnamese labels with no placeholder. The test fails even when reached. Generated artifacts (`playwright-report/`, `test-results/`) are committed to git. | `apps/web-portal/e2e/lobby.spec.ts` · `apps/web-portal/playwright-report/` |
| **F-24** | High | Deploy pipeline: `appleboy/ssh-action@master` (unpinned, mutable tag = supply-chain risk), then `git reset --hard` + `docker compose down` + `up -d --build` on the VPS — guaranteed downtime during rebuild, no health check, no rollback. The remote path `~/my-ascii-game-universe` does not match the repo name (`multiplayer-ascii-game`). | `.github/workflows/deploy.yml:16,21-25` |
| **F-25** | Medium | `.env.example` is empty (0 bytes) while `docker-compose.yml` requires `CF_TUNNEL_TOKEN_1/2` and deploy requires `SERVER_HOST`/`SERVER_USER`/`SSH_PRIVATE_KEY` secrets. Required configuration is undiscoverable. | `.env.example` · `docker-compose.yml:14,27` |
| **F-26** | Medium | Config drift: `lucide-react` is `^1.22.0` in home-page but `^0.378.0` in web-portal (different majors of the same icon lib); workers 3/4 share cpusets `"2"`/`"3"` with workers 1/2, contradicting the documented one-service-per-core pinning strategy; worker ports are independently hardcoded in four places (lobby, client, compose, nginx). Cosmetic fake data on the home page (hardcoded CCU counts, "ENCRYPTED SSL SESSION ACTIVE"). | `apps/*/package.json` · `docker-compose.yml:87,100` · `apps/home-page/app/page.tsx:17-20` |

## 4. Documentation-vs-reality gap table

The pre-review docs claimed the following as **[Done]**. Actual status as verified against code:

| Claim (old README tasklist) | Actual status | Findings |
|---|---|---|
| Lockstep Engine (15Hz/30Hz) | **Partial** — tick loops exist in workers, but `lockstep-engine` package itself is unused; runtime is full-state broadcast, not input lockstep | F-07, F-16 |
| Fixed-Point Math & Deterministic PRNG | **Partial** — implemented and used, but float-mediated mul/div and float isometric conversion weaken the guarantee | F-20 |
| Game Logic: Uno / Zombie / AoE / StarCraft | **Implemented** — all four engines exist and implement `IGameEngine` | — |
| Binary Protocol (12 bytes/command) | **Absent** — no encoder exists; the only reference is a broken import | F-05 |
| FNV-1a Hash & Active Desync Consensus | **Broken/dead** — FNV-1a exists in core-math; consensus is unwired dead code with unresolvable imports | F-06 |
| Game Servers Worker 1→4 (Bun) | **Broken** — all four crash on WS open/close due to missing import | F-01 |
| Next.js Web Portal (Lobby UI) | **Broken by default** — lobby WS URL literal; renders, but room list requires env override | F-04 |
| Canvas ASCII Renderer (layering) | **Partial** — renderer works; client calls a method it doesn't have in 2 of 4 games | F-02 |
| Client Interpolation (Lerp) & Jitter Buffer | **Partial** — ad-hoc lerp works; JitterBuffer unused | F-07 |
| Game Lobby API (Smart Matchmaking via Redis) | **Partial** — create/list/join works; "smart" routing is a hardcoded port map | F-15 |
| Docker CPU Pinning & Zero-Disk Redis | **Implemented** (with double-pinned cores contradicting the design) | F-26, F-18 |
| Cloudflare Tunnels & Nginx Gateway | **Broken** — WS proxy targets 127.0.0.1 inside the nginx container | F-19 |
| Stateless Prometheus Telemetry | **Broken** — exporter never imported; endpoint throws | F-01 |
| Snapshot Catch-up & Reconnect Protocol | **Partial/Absent** — server writes snapshots (never reads); client handler is a TODO | F-08, F-09 |
| Server-side Rate Limiting & Anti-Cheat | **Partial** — ownership forcing exists; rate limit broken and in 1 of 4 workers | F-14 |
| CI/CD Pipeline (GitHub Actions) | **Broken** — cannot pass; malformed YAML step; deploy has no health/rollback | F-21, F-24 |

Additional structural doc defects (all corrected in this overhaul):

- Old `ARCHITECTURE.md` §8 repo tree omitted `apps/game-servers/game-rts-sc`, `apps/game-servers/game-zombie`, and `packages/game-logic-starcraft` — three shipped workspaces.
- Its embedded docker-compose showed 2 workers and no lobby service; the real file has 4 workers + lobby.
- §7 documented a `/game/[gameId]` SEO route that exists in no app.
- §15.B's config sample diverged from the real `GlobalGameRegistry` (missing `starcraft-1`, stale zombie balance values).
- Two overlapping tasklists (`tasks.md` and README) both drifted from reality.
- A "Zero-Compression Directive" forbade restructuring the architecture doc — an anti-maintenance rule that guaranteed the drift above. It is retired and replaced by the **Doc–Code Sync Rule** in [ENGINEERING_STANDARDS.md](./ENGINEERING_STANDARDS.md) §10. No knowledge was lost in this overhaul: aspirational designs (binary protocol, consensus, dynamic routing, horizontal scaling) were relocated to [ROADMAP.md](./ROADMAP.md) as **Planned** work; the prior document is preserved in git history.

## 5. Risk assessment

| Risk | Likelihood | Impact | Driver findings |
|---|---|---|---|
| Player cannot complete a session (crash/disconnect) | Certain today | Critical | F-01, F-02, F-03, F-19 |
| Impersonation / griefing in rooms | High once playable | High | F-11, F-13, F-14 |
| Total state loss on any restart | Certain on restart | Medium (by design, but undocumented) | F-09, F-18 |
| Single-core saturation per game under load | High at modest CCU | High | F-15, F-16, F-17 |
| Regression invisibility (no tests, red CI, vacuous lint) | Certain | High | F-21, F-22, F-23 |
| Supply-chain / deploy failure without rollback | Medium | High | F-24 |
| Engineering decisions made on false "Done" claims | Already occurred | High | §4 table |

## 6. Recommendation

Adopt the phased plan in [ROADMAP.md](./ROADMAP.md):

- **P0 — Stabilize (1–2 weeks):** fix F-01…F-05, make CI truthful, seed golden-master determinism tests, populate `.env.example`, resolve the snapshot/restart contradiction, quarantine dead code.
- **P1 — Production-ready (2–6 weeks):** signed guest tokens, schema validation, uniform rate limiting, fix the prod WS path, deploy health checks + rollback, working telemetry, honest E2E.
- **P2 — Scale (metric-gated):** dynamic room routing, delta/interest-managed state sync, and an explicit lockstep-vs-server-authoritative decision — **only after P1 metrics show real load**.

One architectural decision needs an owner: the engines were built for input-lockstep, but the runtime is server-authoritative full-state broadcast. Both are viable; running half of each (deterministic engines + full-state JSON) pays the costs of both and collects the benefits of neither. See ROADMAP P2.3.

---

## 7. Addendum — second-pass review (2026-07-02)

A follow-up review of the same commit range (all F-01…F-26 code defects re-verified as still present; the intervening PR #5 changed documentation only). This pass examined execution paths end-to-end and found **14 additional findings**, two of them more severe than anything in §3. Same severity vocabulary. The remediation plan for everything below is the rewritten [ROADMAP.md](./ROADMAP.md) (Phases 0–2) and the target design in [FOUNDATION.md](./FOUNDATION.md).

### 7.1 New critical findings

| ID | Sev | Finding | Evidence |
|----|-----|---------|----------|
| **F-27** | Critical | **Real-time rooms can never start (WAITING deadlock).** The zombie/aoe/sc tick loops run only while `state.status === 'PLAYING'`, but status flips to `PLAYING` only *inside* `engine.update()` when the queued JOIN input is processed — and `engine.update()` is only ever called *by* the tick loop. The JOIN pushed in the WS `open` handler is never drained. No explicit start message exists anywhere. Uno escapes only because its worker calls `engine.update` synchronously in `open`. This supersedes F-20's assumption that "SC/zombie start with 1 player" — they start never. | tick gate: `game-zombie/src/index.ts:20`, `game-rts-aoe:18`, `game-rts-sc:18` · status flip: `game-logic-zombie:43-44`, `game-logic-aoe:77`, `game-logic-starcraft:63` · JOIN queued-not-processed: `game-zombie:68`, `game-rts-aoe:65`, `game-rts-sc:65` · uno exception: `game-uno:58` |
| **F-28** | Critical | **Deployed topology cannot run four games.** `docker-compose.yml` runs all four workers from the *same* image `ascii-game-server:latest`, differing only by `WORKER_PORT` env — but the workers are four distinct apps with different engines, and **no Dockerfile exists in the repository**. As written, at most one game's code can be listening behind the four routed ports. F-26 noted port/cpuset drift but not this. | `docker-compose.yml:59,72,85,98` · no `Dockerfile*` anywhere in repo |
| **F-29** | Critical | **StarCraft client crashes on sprite init.** `ScSpriteCache` is a static-only class (no cache-accepting constructor, no instance `preRenderAll()`), but the join page instantiates it and calls `preRenderAll()` → `TypeError`. Even if guarded, its sprites are registered in a private static map that `renderer.drawSprite()` never reads, so SC entities would render nothing. Distinct from F-02. | `apps/web-portal/app/join/[roomCode]/page.tsx:163-164` · `packages/ascii-renderer/src/sc/ScSpriteCache.ts` |

### 7.2 New high findings

| ID | Sev | Finding | Evidence |
|----|-----|---------|----------|
| **F-30** | High | **Home page routes to the wrong games.** Its card ids (`'aoe'`, `'starcraft'`, `'zombie'`, `'uno'`) do not match the registry ids (`aoe-1`, `starcraft-1`, `zombie-invasion`), and the join page's id switch falls through to Uno for unknown ids — so every non-Uno card silently loads Uno. Only Uno is reachable from the home page. | `apps/home-page/app/page.tsx:16-21` · fallback: `app/join/[roomCode]/page.tsx:56-59` |
| **F-31** | High | **Purity contract violated by 3 of 4 engines.** `update()` mutates the input state in place (`const nextState = currentState`) in zombie/aoe/sc. The `IGameEngine` reducer contract (return a state) is honored in letter only; snapshot/rollback/golden-master testing is impossible without external deep-cloning. Uno alone deep-clones. | `game-logic-zombie:31` · `game-logic-aoe:49` · `game-logic-starcraft:31` · uno clone: `game-logic-uno:68` |
| **F-32** | High | **Engine singletons + unserialized RNG.** Each worker instantiates **one** engine shared by all rooms, and engines hold per-room mutable instance state (`this.prng` set in `initialize` — a second room overwrites the first's; zombie's `this.flowField`/`this.tempVec`). PRNG position is never carried in `TState`, so `serializeState`/Redis snapshots cannot restore it (any future randomness in `update()` desyncs on catch-up, undermining the F-08/F-09 protocol). `initialize(config)` ignores the config entirely — seed and maxPlayers are unused; a **fourth** hardcoded seed exists that F-20 missed (aoe = 9999). | singletons: `game-zombie/src/index.ts:9`, `game-rts-sc:9` · instance state: `game-logic-aoe:8`, `game-logic-starcraft:5,8`, `game-logic-zombie:5-12` · aoe seed: `game-rts-aoe/src/index.ts:61` |
| **F-33** | High | **The balance registry is structurally unreachable.** No `game-logic-*` package depends on `@ascii-game/game-configs`, and `GameRoomConfig` has no balance field — so `balanceSheet` values *cannot* reach any engine. The zombie 500-vs-5000 divergence (F-20) is one instance of a class: zombie `heroMoveSpeed` 1500 hardcoded vs 2000 configured; zombie spawn ≈1000 ms vs `zombieSpawnIntervalMs: 5000`; SC balanceSheet is `{}` while its engine hardcodes base/marine/mutalisk/minerals; all three AoE config keys are dead (no gather logic, CLUBMAN never spawned). | `packages/game-logic-*/package.json` (deps) · `shared-types/src/index.ts:4-9` · `game-logic-zombie:50-51,58` · `game-configs:44-48,58-62` |
| **F-34** | High | **Disconnects leak state everywhere.** The WS `close` path only removes the socket from the connection set: the player is never removed from game state (ghost heroes/hands persist), the Redis `players` count is never decremented, `activeRooms` entries are never deleted when empty, and no code ever deletes `room:*:metadata` keys — so the keyspace that F-17 scans grows without bound. | all four workers' `close` handlers · `core-socket/src/index.ts:26-36` |
| **F-35** | High | **Zombie rate limit is a permanent lockout.** The counter map is cleared only inside the tick loop, which (per F-27) never runs while a room is stuck in WAITING — but `message()` increments unconditionally. After 5 messages a player is dropped forever with no reset path. Compounds F-14. | `game-zombie/src/index.ts:25` (clear, unreachable) · `:79-84` (check/increment) |

### 7.3 New medium/low findings

| ID | Sev | Finding | Evidence |
|----|-----|---------|----------|
| **F-36** | Medium | **Uno's rules are largely unimplemented.** (a) Card effects: SKIP/REVERSE/DRAW_2/WILD_DRAW_4 only advance the turn; REVERSE never flips `direction`; no forced draws (`drawPenaltyCount`/`wildPenaltyCount` config unused). (b) No discard legality: any card the player owns is playable regardless of color/value match. (c) Soft-lock: `ACT_DRAW` on an empty draw pile does nothing *and* the turn does not advance; there is no reshuffle of the discard pile. Positive correction to earlier assumptions: win detection **does** exist. | effects: `game-logic-uno:96-112` · legality: `:59-64` · soft-lock: `:88-95` · win check: `:108-111` |
| **F-37** | Medium | **Unvalidated movement magnitude / no bounds.** Zombie hero movement is `hero.x += input.dirX * 1500` with `dirX` an unvalidated client-supplied number (F-13) — arbitrary teleportation; no engine clamps any entity to `mapDimensions`. | `game-logic-zombie:50-51` |
| **F-38** | Medium | The Uno worker does **not** force `input.playerId` from the socket identity (the three real-time workers do) — within-room impersonation is possible independently of F-11. | `game-uno/src/index.ts` message handler vs `game-zombie:76`, `game-rts-aoe:71`, `game-rts-sc:71` |
| **F-39** | Low | The client's rAF render-loop effect lists per-tick state in its dependency array, so the loop is torn down and re-created up to 30×/s. It should mount once and read refs. | `app/join/[roomCode]/page.tsx:168-350` (deps at `:350`) |
| **F-40** | Low | `window.gameWs` global is the input transport; the zombie keyboard effect works only by accident of effect ordering + ref mutation. Fragile foundation for any generic client shell. | `page.tsx:34,145,365` · `:30-49` |

### 7.4 Found during Phase-0 remediation (same date)

Two further defects surfaced only when the fixes above made the toolchain actually run:

| ID | Sev | Finding | Evidence |
|----|-----|---------|----------|
| **F-41** | Critical | **The five server workspaces were never pnpm workspace members.** `pnpm-workspace.yaml` declared `apps/*`, which does not match the nested `apps/game-servers/*` directories — so `core-socket` and all four workers never had their dependencies installed, never ran under turbo, and the documented quickstart (`cd apps/game-servers/game-rts-sc && bun run src/index.ts`) failed on module resolution from any fresh clone. Fixed by adding the `apps/game-servers/*` glob (and a package.json `workspaces` field for Bun, which does not read pnpm-workspace.yaml — required for the Docker image). | `pnpm-workspace.yaml` (pre-fix) · `package.json` |
| **F-42** | Critical | **The game client was syntactically invalid TypeScript.** `app/join/[roomCode]/page.tsx` contained eleven backslash-escaped template literals (`\`…\${…}\``) — the file could never compile, so `next build` had never succeeded for web-portal and no game was ever reachable through this page. Undetected because lint was stubbed (F-22) and no typecheck/build stage ran (F-21). Fixed by stripping the escapes; the truthful CI pipeline now guards against recurrence. | `app/join/[roomCode]/page.tsx:68,88,94,100,122,189,201,210,251,287,340` (pre-fix) |

### 7.5 Scope corrections to §3

- F-13: the Uno worker's `catch` **does** log (`console.error`) — the empty-catch pattern is zombie/aoe/sc (and the client page).
- F-15: ports are duplicated in **five** places, not four (lobby map, worker defaults, docker-compose, client page, `infra/scripts/load-test.ts:7`).
- F-20: four hardcoded seeds, not three (uno 12345, zombie 1234, sc 777, **aoe 9999**).

### 7.6 Revised risk picture

F-27/F-28/F-41/F-42 change the §5 headline: **before Phase 0, no game was playable through the shipped client at all** — the client never compiled (F-42), the servers were uninstallable from a fresh clone (F-41), real-time rooms deadlocked (F-27), and the deployed topology ran one game's code on four ports (F-28). The remediation ordering stands, with Phase 0 of the rewritten [ROADMAP.md](./ROADMAP.md) absorbing the new criticals, and the structural causes (copy-paste workers, no framework layer, decorative SSOT) addressed by the foundation redesign in [FOUNDATION.md](./FOUNDATION.md).
