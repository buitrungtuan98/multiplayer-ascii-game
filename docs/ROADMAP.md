# Roadmap — ASCII Multiplayer Game Universe

> **This is the single source of truth for planned and in-flight work.**
> Finding IDs (`F-xx`) reference [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md) (F-01…F-26 §3, F-27…F-40 §7). Target designs: [FOUNDATION.md](./FOUNDATION.md) (framework), [BOTS.md](./BOTS.md) (bots/single-player), [designs/chicken-invaders.md](./designs/chicken-invaders.md) (first new title). Status labels: [ENGINEERING_STANDARDS.md](./ENGINEERING_STANDARDS.md) §10.
>
> **Restructured 2026-07-02** from the P0/P1/P2 plan into Phases 0–2 after the second-pass review (F-27+) and the foundation/bot designs. Every former item id is preserved in the mapping table (§Mapping) and may still be referenced.
>
> Effort: **S** < 1 day · **M** 1–4 days · **L** 1–2+ weeks. Sized for a small team on a single free-tier VPS.

Ordering principle: **make it run (Phase 0) → make it a framework, with security built in once (Phase 1) → make the games, then scale on measurements (Phase 2).**

---

## Phase 0 — Stabilize (target: 1–2 weeks)

> **Status: Implemented (2026-07-02).** All items below landed in one change set, plus two defects found during the work: the server workspaces were never pnpm workspace members (F-41) and the game client was syntactically invalid TypeScript (F-42) — see [ARCHITECTURE_REVIEW.md §7.4](./ARCHITECTURE_REVIEW.md). Verified: `typecheck` (16 workspaces) / `lint` (13) / `test` (5 suites, golden masters pinned with double-run) / `build` (4) all green; all four workers smoke-tested live over real WebSockets (join → PLAYING → inputs applied → disconnect → Redis keys GC'd); the Docker image build path validated by replaying its steps with Bun. CI green *on main* completes when this branch merges.

Goal: **all four games playable end-to-end in local dev**, CI green and honest, regressions visible. These are surgical fixes to the *current* code — no framework work; anything Phase 1 will rebuild gets the minimal patch only.

| # | Item | Fixes | Effort | Acceptance criterion |
|---|---|---|---|---|
| 0.1 | Import `PrometheusExporter` in all four workers (or strip the calls until 1.6). | F-01 | S | WS connect/disconnect and `GET /metrics` complete without `ReferenceError` on every worker. |
| 0.2 | **Break the real-time start deadlock (interim):** process the JOIN input synchronously in the WS `open` handler (the Uno pattern) in zombie/aoe/sc, so `status` can reach `PLAYING` and the tick loop engages. The proper FSM lands in Phase 1 (FOUNDATION §4.1). | F-27 | S | A zombie/aoe/sc room reaches PLAYING and ticks with one connected client. |
| 0.3 | Move the zombie rate-limit clear out of the PLAYING-gated loop (own interval), or drop the limiter until 1.4. | F-35, F-14 | S | A player who sends 6 messages in WAITING is not permanently locked out. |
| 0.4 | Client crash fixes: `renderer.clear()` → `clearForeground()` (uno/zombie paths); PING handler uses the `ws` closure not `ws.current`; lobby WS default URL uses backticks computed client-side; rewrite `ScSpriteCache` as an instance class over the shared `AsciiSpriteCache` (match the other three); fix home-page game ids to registry ids. | F-02, F-03, F-04, F-29, F-30 | M | Each of the four games renders a session without console exceptions; every home-page card reaches its own game's lobby; PONG observed server-side. |
| 0.5 | **Write the missing `Dockerfile`** (oven/bun workspace build) and give each compose worker service the right startup command/env for its game (per-game `GAME_ID`-style var or distinct commands) so four different games actually listen on the four ports. | F-28 | M | `docker compose up` yields four workers answering with four different engines (verify via each root response string). |
| 0.6 | Minimal disconnect hygiene: on WS close, remove the player from game state (LEAVE input or direct roster removal), decrement Redis `players`, delete room keys when the room empties. | F-34 | M | After all clients disconnect, the room's Redis keys are gone and re-listing shows no ghost rooms. |
| 0.7 | Uno soft-lock: on `ACT_DRAW` with an empty pile, reshuffle discard (minus top card) into the draw pile using the seeded PRNG; if still empty, advance the turn. | F-36c | S | Scripted game exhausting the pile terminates; no stuck turn. |
| 0.8 | Delete `infra/scripts/load-test.ts` (broken import; binary protocol is 2.g). | F-05 | S | Repo-wide `tsc --noEmit` passes. |
| 0.9 | **CI truthful:** fix the malformed step in `ci-cd.yml`; stages run only what exists (`install → typecheck → lint → build`); real `next lint` replaces the echo stubs (align `eslint-config-next` to Next 14); root `typecheck` script; delete committed `playwright-report/`/`test-results/` and gitignore them; quarantine the string-asserting E2E spec until 1.8. | F-21, F-22, F-23, F-26 | M | CI passes on main and every green stage executed real work. |
| 0.10 | **Golden-master baselines:** unit tests for `core-math` (FixedPoint edges, PRNG sequence, FNV1a vectors, FlowField); per-engine reducer tests; golden-master hashes (seed + scripted inputs → FNV1a state hash) recorded against the current engines — these become the parity baseline for Phase 1 ports (FOUNDATION §9.1, PR3). | F-20, F-21 | M | An intentional off-by-one in any engine constant fails CI. |
| 0.11 | Config hygiene: populate `.env.example` with every variable read (`CF_TUNNEL_TOKEN_1/2`, `REDIS_URL`, `PORT`/`WORKER_PORT`, `NEXT_PUBLIC_LOBBY_API_URL`, `NEXT_PUBLIC_LOBBY_WS_URL`); document deploy secrets in CONTRIBUTING.md. | F-25 | S | A new developer goes clone → running lobby+worker+portal using only README/CONTRIBUTING + `.env.example`. |
| 0.12 | Dead-code disposition: remove/quarantine `consensus.ts` (design preserved as 2.h); remove the duplicate renderer export. | F-06, F-10 | S | No unimported files under `apps/`; lint clean. |

**Phase 0 exit criteria:** four games playable e2e in dev (two browsers, create → join → play → finish/disconnect cleanly); CI green and honest; golden baselines recorded; `docker compose up` runs four real games.

> Superseded by design: the old P0.5 "state-durability decision" is resolved as a **per-game persistence policy** (FOUNDATION §4.6, Decision D6) — turn-based games snapshot+reload, realtime games are ephemeral and documented as such. The dead realtime snapshot writes (F-09) are deleted in Phase 1 PR5–PR8.

---

## Phase 1 — Foundation (target: 3–5 weeks)

> **Status: Implemented (2026-07-03)**, except the deploy leg of 1.8. Items 1.1–1.7 and 1.9–1.11 landed as the strangler sequence PR1→PR10; the legacy stack (`apps/game-servers/*`, `game-logic-*`, `lockstep-engine`, the per-game `join` page) is deleted. Exit criteria verified live: all four games hold their golden baselines (tick-for-tick parity suites ran before each legacy delete — see git history; intentional divergence: zombie heroes now clamp at the map edge, F-37); `new-game` scaffolds a compiling, registered stub; a solo zombie room with `bots:[{difficulty:'EASY'}]` plays end-to-end; `docgen --check` gates CI; ports live only in `topology.ts`, identity only in tokens; all four games verified in a real browser (Playwright, data-testid spec). **1.8 closed (2026-07-03):** the deploy pipeline is hardened (F-24 — GHCR images tagged by git SHA, zero third-party actions, health-gated `--wait` rollout, auto-rollback to `.last-good-tag`; `infra/scripts/deploy.sh`), both Next apps gained standalone Dockerfiles + compose services (the portal finally exists in the production topology behind `/lobby`, `/play`, `/portal-assets`), and the gateway path was **verified through a real nginx**: a full browser session with every WebSocket on the named paths, no direct ports. `docgen --check` now enforces compose ↔ Topology ↔ nginx coherence (service names, GAME_ID, ports) — the class of dangling-upstream bugs it caught (`game-worker-5` vs `game-worker-chicken-invaders`) is structurally dead. Remaining: the first real VPS + Cloudflare-tunnel run (needs production credentials); smarter per-game bots were Phase 2 (done).

Goal: the framework in [FOUNDATION.md](./FOUNDATION.md), delivered by the strangler sequence PR1→PR10 (§8 there), with **security implemented once in the shared runtime instead of four times**, documentation generated from code, and the bot seam proven. The repo stays runnable at every step; each ported game must match its Phase-0 golden baseline (intentional divergences called out per STANDARDS §7).

| # | Item (→ FOUNDATION §) | Absorbs / fixes | Effort |
|---|---|---|---|
| 1.1 | **Engine SDK** — `BaseGameEngine`, `BaseGameState` (+`rngState`), `Entity`, `MovementSystem`, golden harness with double-run + round-trip purity checks; `PRNG.getState/fromState`; per-room engine instances; typed balance via `RoomInitConfig` (→ §3). PR1–PR4. | F-31, F-32, F-33, F-20 (seeds/hash) | L |
| 1.2 | **Server runtime + generic worker** — room FSM with explicit host START, unified tick driver (realtime / event-driven / turn-timer), seats/roster, disconnect grace + room GC + `rooms:index:<gameId>` set, per-game persistence policy, shared telemetry + `/healthz`, one `apps/game-server` + Dockerfile (→ §4). PR5. | F-27 (structural), F-34, F-17, F-09, F-18, F-01 | L |
| 1.3 | **Auth: HMAC guest tokens** issued by lobby (create + new join endpoint), verified on WS upgrade; identity from token only; `wsUrl` returned by lobby; room codes use the full alphabet (→ §4.3). | F-11, F-38; old P1.1 | M |
| 1.4 | **Input pipeline:** zod protocol envelope + per-game schemas in shared-types, token-bucket rate limit per connection, CORS allowlist from env, structured rejection logging (→ §4.5). | F-13, F-12, F-14, F-37; old P1.2, P1.3 | M |
| 1.5 | **Topology single source** — `game-configs/src/topology.ts`; lobby port map, worker defaults, and client URLs all derive from it; nginx conf generated; production WS path works through the gateway (→ §6). | F-15, F-19, F-26 (ports); old P1.4 | M |
| 1.6 | **Client shell + client SDK** — `GameShell`, `/play/[roomCode]`, per-game `ClientGameModule`s, `InterpolationBuffer`, `Camera`, `GameSocket` (internal PING/PONG), data-driven sprite loading; LOBBY-phase roster UI with host START button (→ §5). PR6. | F-02, F-03, F-19, F-29, F-39, F-40, F-07 (JitterBuffer retired) | L |
| 1.7 | **Port all four games** onto the SDK/runtime/shell; delete legacy workers, `core-socket`, `lockstep-engine`, `game-logic-*`, per-game sprite caches, legacy join page (→ §8 PR7–PR9). | F-06, F-10 (final) | L |
| 1.8 | **Deploy + E2E hardening:** pin Actions by SHA; images built/tagged in CI, VPS pulls tags, `--wait` on healthchecks, rollback = previous tag; honest Playwright smoke with `data-testid` (home → lobby → create with 1 bot → START → first STATE frame). | F-24, F-23; old P1.5, P1.7 | M |
| 1.9 | **Docgen + scaffolder** — `scripts/docgen.ts` (README catalog/service tables, generated GAMES.md + CODEMAP.md + nginx.conf, `--check` in CI) and `pnpm new-game` (→ §7). PR9. | F-26 (drift class); STANDARDS §10 mechanized | M |
| 1.10 | **Bot framework + simulator + seam proof** — `bots.ts` contracts, difficulty profiles in manifests, runtime bot seats, `packages/game-simulator` with determinism/liveness gates, random-walk zombie bot e2e ([BOTS.md](./BOTS.md) §1, §3). PR10. | — (new capability) | M |
| 1.11 | Workspace hygiene: `lucide-react` one major; pnpm `catalog:`; remove/label fake home-page data. | F-26 (rest); old P1.8 | S |

**Phase 1 exit criteria:**
- All four games run on the new runtime with golden parity against Phase-0 baselines.
- `pnpm new-game demo-game` scaffolds a package that compiles, registers, and serves a stub room.
- A solo room with `bots:[{difficulty:'EASY'}]` is playable in at least one game.
- `docgen --check` gates CI; zero hardcoded ports outside `topology.ts`; zero identity outside tokens.
- A full session works through nginx (and the tunnel in staging) with no localhost references.

---

## Phase 2 — Games (per-title, then measured scale)

> **Status: title work Implemented (2026-07-03)** — 2a (Uno: full card effects, shared-rules legality, scoring, bot tiers EASY→INSANE), 2b (Zombie: hitscan combat, waves, death/spectate, team-wipe, wingman bots), 2c (Chicken Invaders: built with `pnpm new-game`, ~1.1k LoC in one folder, zero new server code — the framework acceptance test passed), and 2d (AoE: gather/train/combat/elimination loop + 3-state bot) all landed with per-title acceptance met: live human-vs-bot sessions through the lobby to a terminal state, green 10k-tick simulator runs with stable replay hashes, re-pinned goldens (intentional rule changes called out per STANDARDS §7). 2e decided: SC stays a labeled demo (see decision log). The runtime gained the turn-based bot driver (`ServerGameModule.currentTurnPlayerId` + think-delay scheduler) that 2a required. **Open:** the measured-scale items 2f–2i remain gated on production telemetry.

Goal: each title becomes a *complete* game on the foundation. Universal acceptance per title: **playable end-to-end vs bots** (1 human + bots from lobby → START → terminal state) **plus a green 10k-tick simulator run** with a stable replay hash ([BOTS.md](./BOTS.md) §3). Ordered by value/effort.

| # | Title work | Content | Effort |
|---|---|---|---|
| 2a | **Uno — complete + bots** (proves the turn-based path) | Card effects (SKIP; REVERSE flips `direction`, acts as SKIP for 2 players; DRAW_2/WILD_DRAW_4 force-draw + skip); discard legality via shared `getLegalMoves` (also used by the Uno bot); reshuffle (done in 0.7); score tally on the existing win detection; bot tiers EASY→INSANE ([BOTS.md](./BOTS.md) §2.1). UNO-call: optional, defer. | S/M |
| 2b | **Zombie — complete + wingman** (proves the realtime path) | SHOOT hitscan with cooldown+damage from balance; zombie contact damage + hero death (dead = spectate); wave system (perimeter spawns replacing fixed (0,0), scaling count/hp, inter-wave grace); team-wipe → FINISHED; endless + score; wingman bot ([BOTS.md](./BOTS.md) §2.2). MOVE clamping landed in 1.4. | M |
| 2c | **Chicken Invaders — new title** (proves the new-game path) | Built with `pnpm new-game` per [designs/chicken-invaders.md](./designs/chicken-invaders.md). Budget: ~1,100 LoC in one folder + registry lines, zero new server code — treat any excursion beyond that as a framework defect. | M |
| 2d | **AoE — minimal complete RTS loop + bot** | Gather (villager→resource→deposit cycle on `villagerGatherRate`); TRAIN_VILLAGER/TRAIN_CLUBMAN with costs+build ticks; ATTACK_ENTITY combat with range/cooldown/death; lose on Town Center destruction, last-standing wins; 3-state RTS bot ([BOTS.md](./BOTS.md) §2.3). | L |
| 2e | **StarCraft — decision point (recommend DEFER)** | SC and AoE are today the same movement demo with different sprites; finishing both doubles an L for zero framework learning. Recommendation: hide `starcraft-1` from the lobby (or label "demo") until 2d ships, then either port AoE's systems across (S/M then) or fold both into one ASCII-RTS title. Decide with 2d's learnings. | — |

### Measured scale (unchanged in substance from the old P2 — gated on Phase-1 telemetry showing real load)

| # | Item | Notes |
|---|---|---|
| 2f | **Dynamic room→worker routing** — worker self-registration in Redis with heartbeat TTL; lobby assigns least-loaded; `Topology.workers` reads replaced lobby-side only (FOUNDATION §6 keeps client/nginx contracts unchanged). | old P2.1 |
| 2g | **Bandwidth reduction, in measured order:** (a) measure bytes/tick per room via telemetry; (b) delta sync + interest management; (c) binary encoding (the preserved 12-byte design) only if (b) is insufficient. **(a) MEASURED 2026-07-03** (`infra/scripts/load-probe.ts`, zombie — the heaviest state — full 4-seat room, 2 humans + 2 HARD bots, 20s & 60s windows): **≈1.3 KB/STATE frame, ≈40 KB/s (0.32 Mbps) down per client, worker tick latency 1–3 ms.** Extrapolation: 10 concurrent full rooms ≈ 13 Mbps egress — far inside a free-tier VPS. **Decision: (b)/(c) are NOT needed at current scale.** Re-run the probe and revisit when concurrent-clients × 40 KB/s approaches ~20% of VPS bandwidth, or if deep waves push frames past ~5 KB. | old P2.2 |
| 2h | **The lockstep decision** — engines are lockstep-ready reducers; runtime is server-authoritative broadcast. Option A: wire lockstep for RTS (input-relay, checksum voting via FNV-1a, snapshot catch-up — designs preserved from the original architecture). Option B: commit to server-authoritative and delete the checksum protocol types. Either is sound; the hybrid is not. Needs an owner. | old P2.3 |
| 2i | Preserved designs, unscheduled: multi-VPS horizontal scale; input aggregation (only under 2h-A); `/game/[gameId]` SEO pages; object-pooling enforcement after profiling. | old P2.4 |

---

## Phase 4 — Go-live & product polish (from the 2026-07-03 PM/SA assessment)

> Phases 4A/4B/4C were scoped in the product assessment (delivered in-session); only 4A is committed work — 4B/4C stay proposals until real players justify them.

### 4A — Go-live blockers & minimum UX

> **Status: Implemented (2026-07-03).** Everything below verified by the full gate (typecheck/lint/test/build/docgen `--check`), the Playwright stack spec, and a dedicated mobile run (iPhone-13 viewport 390×844, touch): create room with bots from the lobby → controls overlay → START → d-pad drives the hero → responsive canvas fits the viewport (390×292.5 CSS px).

| # | Item | What landed |
|---|---|---|
| 4A-1 | Production-blocking defects | `homeHref()` replaces hardcoded `http://localhost:3000` links (portal `/` page rebuilt as a static lobby index — it used to `redirect()` to localhost, breaking prod *and* the container healthcheck); internal `PORT:` leak in the room list replaced with room status; favicon (`icon.svg`) + typed `metadata`/OpenGraph for both Next apps. |
| 4A-2 | In-game UX | GameShell renders a controls overlay from `manifest.docs.controls` (toggle `?`, auto-hides after START); FINISHED panel with **Chơi lại** (recreates the room with the same bot roster, parsed from `BOT_<TIER>_*` seat names) and **Về sảnh**; copy-invite-link button; join-by-code box in the lobby; canvas HUDs translated to Vietnamese across all five games (chrome was already Vietnamese — EN/VI mix is gone). |
| 4A-3 | Mobile support | `ClientGameModule.touchControls` declarative contract (`dpad` + action `buttons`); GameShell renders a hold-to-repeat virtual d-pad + buttons on touch devices during PLAYING (zombie: d-pad; chicken: d-pad + BẮN/TÊN LỬA; AoE: DÂN/LÍNH + existing tap-select/move; Uno was already tap-first); canvas is responsive (`w-full h-auto`) with pointer coordinates rescaled by `canvas.width / rect.width`. |
| 4A-4 | Ops readiness | Uptime: point a free monitor (UptimeRobot / healthchecks.io) at `/healthz-gateway` (documented in CONTRIBUTING); load measured with `infra/scripts/load-probe.ts` — numbers recorded in the 2g row above, closing 2g-a. |

### 4B — ASCII Shooter & RAM-backed retention

> **Status: Implemented (2026-07-04).** chicken-invaders is now the complete **"ASCII Shooter"** (display rename only — the gameId stays `chicken-invaders`, see the decision log). Delivered in nine work packages (4B-1…4B-9), each green through the full gate (typecheck/lint/test/build/docgen `--check`) with the golden hash re-pinned per behavior change and the 10k-tick simulator held deterministic. Verified live in Chromium across desktop + Pixel-7 viewports: mobile joystick auto-fires and input stays frugal (≤3 frames/held-key vs the old ~25), a level-10 resume shows a segmented main boss firing from its weak point, a bonus round rains meteors, the lobby leaderboard renders day/week/month tabs from seeded RAM, the catalog self-sorts by play count, the checkpoint selector offers exactly the unlocked range, and the ⚙ settings panel toggles five sound channels with no external audio fetches. Retention features use **no accounts and no browser storage** — play counters, day/week/month leaderboards, and name-keyed checkpoints live in the existing in-memory Redis (`--save "" --appendonly no`), accepted to reset on restart. Server-side leaderboards-with-accounts remain 4C.

| # | Item | Effort | Acceptance criterion |
|---|---|---|---|
| 4B-1 | **Shared contracts**: per-room `gameOptions` threading (`CreateRoomPayload.options` → Redis meta → `RoomInitConfig.gameOptions`), `GameConfig.checkpoint` capability, `GameConfig.inputPolicy` → runtime token bucket, `GameDocsMeta.controls[].device`, `GameManifest.sounds` | S–M | Lobby 400s on invalid `startLevel`; a valid value reaches `RoomInitConfig` (runtime unit test); per-game input rate observed at the manifest value. |
| 4B-2 | **RAM stats**: Redis play counters (`plays:<gameId>`, INCR on create/join), day/week/month leaderboards (`lb:<gameId>:d|w|m:*`, `ZADD GT`, TTL 2d/8d/32d), name-keyed checkpoints (`cp:<gameId>:<name>`, TTL 30d); worker writes results via new `ServerGameModule.extractResult` seam on FINISHED; lobby `GET /api/game-stats`, `GET /api/leaderboard`, `GET /api/checkpoint` | M | Finishing a bot game lands the human's score in all three period boards (integration test with MemoryRoomStore + live smoke); counters visible via the endpoint. |
| 4B-3 | **Client SDK input upgrade**: declarative `TouchControls.joystick`, opt-in `mapKeyUp`/`mapPointerEvent`/`mapJoystick`, pure `JoystickQuantizer` (dead-zone + hysteresis), `RenderContext.cssScale` | M | Quantizer unit table green; legacy d-pad games byte-identical. |
| 4B-4 | **GameShell mobile UX**: virtual joystick (viewport-fixed, pointer-captured, multi-touch-safe), held-key semantics with blur/visibility stuck-key safety, `pointer: coarse` detection, viewport meta + overscroll hardening, dvh canvas sizing, per-device controls overlay | M–L | Playwright mobile project: joystick drives the ship, page never scrolls; desktop hold-ArrowRight-1s sends ≤3 INPUT frames (regression test for the silent rate-limit drop). |
| 4B-5 | **Engine input model** (chicken): `MOVE_DIR` (held), `MOVE_TO` (mouse-follow), `SET_AUTOFIRE`; state V3; held state cleared on death/disconnect | M | Golden re-pinned; unit: held move applies every tick, MOVE_TO arrives + cancels, autofire respects cooldown, clears on death/disconnect. |
| 4B-6 | **100-level campaign**: product difficulty formulas (HP `1+0.15ΔL+0.002ΔL²`, speed `1+0.03ΔL` cap 2.5×, fire rate `/(1+0.02ΔL)` floor 0.5 s), 6 enemy kinds, mini-boss every 5th / main boss every 10th level, **segmented ASCII bosses** (HP-derived part destruction + weak point that moves per 10% HP bucket, enrage pattern switch < 50%), bonus rounds after each main boss, VICTORY at level 100, `startLevel` resume | L | Formula unit table at L=1/5/10/50/100; goldens re-pinned per step; 10k-tick simulator stays deterministic; live play reaches a boss with visible erosion + moving weak point. |
| 4B-7 | **Weapons & drops**: BLASTER/SPREAD/LASER/TESLA ×4 levels (same-type gift = level up, cross-type = switch keeping level, death = level down), **overheat** (heat per shot, 2.5 s lockout), SHIELD (4 s invuln, guns hot), FOOD accumulator (12 → missile, 40 → life) | M–L | Per-weapon volley/pierce/chain unit tests; overheat lock/recover test; goldens re-pinned; `load-probe` frame size ≤ ~5 KB. |
| 4B-8 | **Sound + settings**: vendored ZzFX + ZzFXM (MIT, ~3 KB, no assets/CDN), `SoundManager` (MUSIC/GUN/ENEMY/BOSS/UI channels + master), manifest-declared SFX, ⚙ settings panel with per-channel toggles, AudioContext gesture unlock | M | Settings panel toggles channels (e2e testids); no external network fetches; other games unaffected. |
| 4B-9 | **Rebrand + docs**: display rename to "ASCII Shooter", per-device Vietnamese tooltips, home-page SEO strings, design doc rewritten to as-built (state drift fixed) + campaign spec, docgen regen, this table's status updated | S–M | `docgen --check` clean; catalog/lobby show the new title; design doc matches shipped types. |

**4B exit criteria:** one full session on a phone (joystick, auto-fire, readable HUD) and one on desktop (mouse-follow + hold-to-fire) from level 1 through a segmented boss; the finished score appears on the day/week/month boards; the catalog self-sorts by plays; a returning player (same name) can start from their unlocked level — all with zero browser storage and zero new services.

### 4B+ — ASCII Shooter client polish (game-feel, prediction, bigger screen)

> **Status: Implemented (2026-07-04).** A **client-only** polish pass on the shipped 4B game — the deterministic engine, golden hash (`1919520767`), and 10k-tick simulator are untouched; the other four games render byte-identically. Each item landed green through the full gate (typecheck/lint/test/build + `docgen --check`) and was verified live in Chromium (see [designs/chicken-invaders.md §12](./designs/chicken-invaders.md)). Details there; summary:

| # | Item | What landed |
|---|---|---|
| 4B+-1 | **Bigger, crisper, responsive canvas** | Per-game opt-in (`ClientGameModule.responsiveCanvas` + `spriteScale`): the shell sizes the buffer to the viewport × `min(dpr,2)` (≤2600/side), contain-fits the field (fixes the old ~80px/side clip), and rebuilds camera/renderer/sprites on resize/rotation/DPR. Verified laptop/wide/retina/iPhone(portrait+landscape)/iPad — fills the screen, HiDPI-crisp, no horizontal scroll. |
| 4B+-2 | **Client-side prediction** | 0-latency local-ship input via dead-reckoning (`predict.ts`, unit-tested bit-identical to the engine step) + error-smoothing reconciliation; toggle in ⚙. No engine/tick/bandwidth change. Verified under injected 150ms×2 latency: predicted x leads the server by ~1 RTT then reconciles with no rubber-band. |
| 4B+-3 | **Juice / game-feel** | Screen shake, ASCII explosion particles, floating score, combo meter, hit/boss flash, muzzle flash — immediate-mode from the prev/target diff, using a client PRNG + unit-vector table (no banned `Math.sin/random`). |
| 4B+-4 | **Accessibility + haptics** | `clientPrefs` seam (sessionStorage): prediction / reduce-motion (OS-seeded, gates juice) / show-hitbox toggles; mobile `navigator.vibrate` haptics on hits. |

### 4B++ — ASCII Shooter engine/server features (difficulty, daily seed, ghost/replay)

> Deterministic-engine / server features layered on 4B, each isolated and reversible. Unlike 4B+ these touch the engine or server — but by design the reference path is unchanged: the golden hash (`1919520767`) and 10k-tick simulator stay valid without a re-pin. See [designs/chicken-invaders.md §13](./designs/chicken-invaders.md).

| # | Item | Status | What landed |
|---|---|---|---|
| 4B++-1 | **Difficulty presets Dễ/Thường/Khó** | Implemented (2026-07-04) | `GameConfig.supportsDifficulty` + `GameRoomOptions.difficulty` (lobby-validated, config-resident like `startLevel`). The engine reads `gameOptions.difficulty ?? 'NORMAL'`; **NORMAL is the identity path** (every multiplier is ×1000‰ / lives Δ0 ⇒ byte-identical serialization ⇒ no golden re-pin). EASY/HARD scale enemy durability (folded into `wave.hpScalePermille`), formation egg rate, boss reload, and starting lives (clamped). Locked by EASY/HARD golden variants + unit tests; verified live (HUD shows 4 vs 2 lives, HARD lays visibly more eggs). |
| 4B++-2 | **Daily / weekly seed challenge** | Implemented (2026-07-04) | Same-seed fair race: `GameConfig.supportsChallenge` + `GameRoomOptions.challenge` (lobby-validated). The lobby derives one seed from the VN-local day / ISO week (`deriveChallengeSeed` = FNV-1a over `periodStamps()`), replacing the random seed, and forces comparable-run defaults (level 1, NORMAL — startLevel/difficulty ignored). A **dedicated challenge leaderboard** (`StatsKeys.challenge`, written on FINISH alongside the period boards) ranks challenge runs against the same-seed field; the lobby shows a create selector + a board toggle. Engine untouched ⇒ no golden re-pin. Verified: two same-day rooms get identical seeds, weekly differs, normal rooms stay random; challenge board GET + record path tested. |
| 4B++-3 | **Match replay** | Implemented (2026-07-04) | `GameConfig.supportsReplay` makes a room record the ordered log of every `engine.update` call (`ReplayFrame`), persisted on FINISH (`RoomStore.saveReplay`, Redis TTL, bounded at `MAX_REPLAY_FRAMES`, `truncated` flag). The client viewer (`/replay/<roomCode>`) fetches the log (lobby GET `/api/replay`), re-simulates through the game's own deterministic engine (`replayStates`, F-32 — no per-frame state stored) and renders via the game's own `renderFrame`, so a replay looks identical to live. Transport = play/pause/scrub/speed; the finished panel links to it. Proven: `replayStates` reproduces a driven game's final state byte-for-byte; a real HARD match recorded, persisted, and re-simulated in-browser. |
| 4B++-4 | **Ghost-race pace overlay** | Implemented (2026-07-04) | Composes 4B++-2 + 4B++-3: a translucent record-run ghost ship + live "KỶ LỤC ⟨score⟩ ▲/▼" pace readout in a daily/weekly challenge game. Server ranks each challenge run's top-human score into `StatsKeys.challengeBest` (period-TTL'd ZSET); lobby GET `/api/challenge-ghost` serves the top live replay; the shell learns the challenge kind from `/api/rooms/:code` (no wire-protocol change), re-simulates the ghost **deferred to idle**, and `ClientGameModule.extractGhostTrack` projects the top-human seat's compact `{x,score,alive}` track, which the shell interpolates to the live tick (same `prev/target/tLerp` as live ships). Honestly framed as a **pace ghost, not a same-enemies race** (world RNG is gameplay-coupled). `RenderContext.ghost` is an optional client-only seam; engine untouched ⇒ golden holds. Verified live (purple ghost + pace score in a daily room; none in a normal room) + unit-tested. |

### 4C — proposed, not committed

Accounts & durable persistence (cross-restart leaderboards), PWA/offline shell — gated on real players and the 2g/2f measurement triggers above.

---

## Mapping — former ids → current items

| Old id | Now | Old id | Now |
|---|---|---|---|
| P0.1 (F-01…F-05) | 0.1, 0.4, 0.8 | P1.1 auth | 1.3 |
| P0.2 CI truthful | 0.9 | P1.2 schema validation | 1.4 |
| P0.3 test seed | 0.10 | P1.3 rate limit + CORS | 1.4 |
| P0.4 env hygiene | 0.11 | P1.4 prod WS path | 1.5 |
| P0.5 durability decision | resolved: FOUNDATION §4.6 (D6) | P1.5 deploy hardening | 1.8 |
| P0.6 dead code | 0.12, 1.7 | P1.6 observability | 1.2 |
| — | — | P1.7 honest E2E | 1.8 |
| P2.1 dynamic routing | 2f | P1.8 dependency hygiene | 1.11 |
| P2.2 bandwidth | 2g | P2.3 lockstep decision | 2h |
| P2.4 preserved designs | 2i | "Games #5+" | 2c + FOUNDATION §7.2 |

---

## Decision log

| Date | Decision | Rationale |
|---|---|---|
| 2026-07-02 | Docs overhauled to as-built truth; aspirational content relocated here; Zero-Compression Directive retired for the Doc–Code Sync Rule. | [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md) §4. |
| 2026-07-02 | Roadmap restructured into Phases 0–2 around the foundation redesign; second-pass findings (F-27…F-40) absorbed into Phase 0/1. | [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md) §7; [FOUNDATION.md](./FOUNDATION.md). |
| 2026-07-02 | Durability (old P0.5): **per-game persistence policy** — turn-based snapshot+reload, realtime ephemeral. | FOUNDATION §4.6 (D6). |
| 2026-07-02 | One generic worker host + one image parameterized by `GAME_ID`; per-game code consolidated to `packages/games/<id>`; bots colocated at `src/bot.ts`. | FOUNDATION D1/D2; [BOTS.md](./BOTS.md) §1.2. |
| 2026-07-02 | Single-player = ordinary room with bot seats; bots are deterministic server-side input sources with data-driven difficulty. | [BOTS.md](./BOTS.md). |
| 2026-07-03 | Phase 2 title work (2a–2d) implemented; per-title acceptance verified live + via simulator gates. | Commits `feat(uno)`, `feat(zombie)`, `feat(chicken-invaders)`, `feat(aoe)` on the Phase-1/2 branch. |
| 2026-07-03 | **2e decided: DEFER.** SC stays a movement demo, labeled "(Demo)" in its manifest (title + description) so the catalog/lobby are honest. Rationale from 2d's learnings: the full RTS loop now lives in AoE on shared SDK seams, so porting it to SC is S/M *when wanted* — but two near-identical RTS titles add no framework learning; revisit (port vs merge) only on real demand. | ROADMAP 2e; [packages/games/starcraft-1](../packages/games/starcraft-1/README.md). |
| 2026-07-03 | **Worker service naming: `game-worker-<gameId>`**, one convention across compose, nginx upstreams, and docs — enforced by the new `docgen --check` coherence pass (it parses compose and asserts names/GAME_ID/ports against `Topology`). Adopted after the check's dry run caught a real dangling upstream. | ROADMAP 1.8; `scripts/docgen.ts`. |
| 2026-07-03 | **Deploys are pulled tags, never builds:** CI pushes GHCR images tagged by git SHA; the VPS runs `deploy.sh <sha>` (pin `TAG=`, `pull`, `up -d --wait`, `.last-good-tag` auto-rollback). Web apps ship as Next standalone images; the portal lives behind `/lobby` + `/play` with assets namespaced at `/portal-assets`. | ROADMAP 1.8 / F-24; `.github/workflows/deploy.yml`, `infra/scripts/deploy.sh`. |
| 2026-07-03 | **2g decided by measurement: no delta-sync / binary encoding at current scale.** Probe numbers (≈1.3 KB/frame, ≈40 KB/s/client, 1–3 ms ticks) put 10 full rooms at ~13 Mbps — re-measure at the triggers in the 2g row before building 2g-b/c. | ROADMAP 2g; `infra/scripts/load-probe.ts`. |
| 2026-07-03 | **Phase 4A (go-live blockers & minimum UX) implemented:** localhost-link/PORT-leak fixes, controls overlay + rematch + invite/join-by-code, Vietnamese HUDs, declarative touch controls + responsive canvas, uptime docs + load measurement. Mobile verified on an iPhone-13 viewport. | ROADMAP Phase 4A; PM/SA assessment (in-session). |
| 2026-07-04 | **4B committed as RAM-only retention:** play counts, day/week/month leaderboards, and name-keyed checkpoints live in the existing in-memory Redis; no accounts, no browser localStorage, reset-on-restart accepted. Results are written **server-side** by the worker (`ServerGameModule.extractResult`) — clients are never trusted with scores. | ROADMAP 4B; product decision in review session. |
| 2026-07-04 | **Chicken Invaders → "ASCII Shooter" display-only:** `gameId`/URLs/services/types keep `chicken-invaders`. A full id rename touches ~34 files plus live Redis keys and player URLs for zero gameplay value; revisit only bundled with a real migration. | 4B-9; blast-radius inventory in the planning session. |
| 2026-07-04 | **Play "count" = entering a room** (create success, join success) — not page views, not FINISHED. Catalogs sort by these counters via `GET /api/game-stats`. | 4B-2. |
| 2026-07-04 | **Per-room options thread as ONE Redis hash field `gameOptions` (JSON) → typed `RoomInitConfig.gameOptions`** — never a new scalar hash field per option. | 4B-1; bounds meta growth. |
| 2026-07-04 | **Held-state inputs for realtime ships** (`MOVE_DIR`/`MOVE_TO`/`SET_AUTOFIRE`): fixes the silent rate-limit drop of OS key-repeat at the root and makes mobile auto-fire cost ~2 frames per gesture. Per-game input budgets via `GameConfig.inputPolicy`. | 4B-4/4B-5; defect analysis in the planning session. |
| 2026-07-04 | **Audio = vendored ZzFX/ZzFXM** (procedural chiptune, MIT, ~3 KB, zero asset files, zero CDN — CSP/offline-safe). Howler.js deferred until real recorded music is wanted. | 4B-8. |
| 2026-07-04 | **4B+ client polish is CLIENT-ONLY:** responsive/DPR canvas (per-game opt-in via `ClientGameModule`), client-side prediction (toggle), juice, and accessibility toggles all live in the shell/client. The engine, golden hash, and 10k-tick simulator are untouched, and the other four games render byte-identically (a `display:contents` wrapper keeps the shared `<canvas>` stable so its 2D context never detaches). | ROADMAP 4B+; [designs/chicken-invaders.md §12](./designs/chicken-invaders.md). |
| 2026-07-04 | **Prediction reconciles by error-smoothing, not input replay:** inputs carry no sequence/ack, so the client dead-reckons the local ship from its own intent and blends toward the authoritative x each STATE (hard-snap on respawn/teleport/large divergence). Verified 0-latency under injected RTT. | 4B+-2; prediction design pass. |
| 2026-07-04 | **Difficulty is config-resident with a NORMAL identity path:** the preset threads via `gameOptions` (like `startLevel`) and the engine applies `mulPermille`/lives multipliers that are exact no-ops at NORMAL (×1000‰, Δ0). So the reference run serializes byte-for-byte — the golden hash and simulator hold with **no re-pin** — while EASY/HARD get their own pinned golden variants. Preferred over a stored `difficultyPermille` state field (no new serialized field at all). | 4B++-1; difficulty design pass. |
| 2026-07-04 | **Daily/weekly challenge derives the seed in the lobby (reusing `periodStamps`), not the engine:** the seed is already an engine input, so a shared, deterministic per-day/week seed needs no engine change — the lobby computes it at create time and stores it like any room seed. Challenge runs rank on a **dedicated** board (not the mixed period board) so the same-seed field competes fairly. | 4B++-2; daily-seed design pass. |
| 2026-07-04 | **Replay stores the input log, not per-frame state:** a match re-simulates from seed + config + the ordered `engine.update` log (F-32), so storage is bounded and the client re-runs the *same* engine — a replay is pixel-identical to live for free. Recording funnels every update through one `applyUpdate` so no call site is missed; the engine is client-importable (no server-only deps), so playback needs no new server render path. | 4B++-3; replay design pass. |
| 2026-07-04 | **Ghost-race is a pace ghost, not a fair race:** an adversarial design pass showed chicken's world RNG is gameplay-coupled (egg/drop/pattern rolls) and aimed eggs track the live player, so a shared seed does NOT reproduce the same enemies once runs diverge. The overlay is therefore scoped to the record ship's position + score (a time-trial pacer), with the shell interpolating the ghost's x by the same prev/target/tLerp as live ships and picking a stable top-human identity so co-op leaves/bots don't make it jump. Challenge signal rides existing room metadata (no ROSTER/protocol change); re-sim is idle-deferred to protect first paint. | 4B++-4; ghost-race design review. |
| *open* | 2h: lockstep vs server-authoritative. | Recommendation: Option A for RTS, server-authoritative for the rest — only with an owner and after Phase-1 telemetry. |
