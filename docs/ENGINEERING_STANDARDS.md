# Engineering Standards — ASCII Multiplayer Game Universe

These are the binding rules for all code and documentation in this repository. They apply equally to human developers and AI agents. They replace the "constitution" sections of the pre-2026-07 ARCHITECTURE.md; the determinism and single-source-of-truth principles from that document are retained and formalized here.

## 1. Scope and amendments

- These standards are versioned like code: changes arrive by pull request, with rationale, and take effect on merge.
- Where a rule and reality conflict, **fix the code or amend the rule** — never leave a rule that everyone ignores (the previous documentation regime failed exactly this way).
- Rules use RFC-style language: **must** = blocking in review/CI; **should** = deviations need a stated reason.

## 2. Languages, runtimes, and versions

- **TypeScript everywhere**, `strict: true`, extending `packages/typescript-config/base.json`. No new JavaScript files.
- **Runtimes:** Bun for game servers (`apps/game-lobby`, `apps/game-server`); Node + Next.js for web apps. Do not mix Bun-only APIs (`Bun.serve`, `Bun.argv`) into `packages/*` — packages must be runtime-agnostic (this is why `server-runtime` sees a narrow socket interface and `Bun.serve` lives in the app).
- Versions are pinned at the root (`packageManager`, `engines`) and must be respected by CI and Docker images.

## 3. Determinism policy (game logic)

Applies to `packages/core-math`, `packages/game-engine-sdk`, and every game's `./engine` entrypoint under `packages/games/*`:

- Engines are **pure reducers**: `update(state, inputs, tick) → newState`. No I/O, no sockets, no Canvas, no React, no reading clocks or environment.
- **No floats in simulation state or math.** All positions/quantities are fixed-point integers via `core-math` `FixedPoint`. Native `Math.random`, `Math.sin/cos/tan/atan2`, and `Date.now()` are banned in these packages (enforced by `packages/eslint-config`).
- Randomness comes only from the seeded `PRNG` in `core-math`; the seed is part of `GameRoomConfig`, issued by the server per room — never hardcoded in a worker.
- Exactly **one** state-hash implementation is canonical for checksums/golden-masters: `core-math` `FNV1a`. Do not introduce parallel hash functions.
- Iteration that affects state must be order-stable (no iteration over unordered structures where order changes results).
- **Enforcement:** the ESLint restrictions above, plus golden-master tests (§7) — same seed + same input script must produce a byte-identical state hash on every run and platform.

## 4. Monorepo architecture rules

- **Dependency direction:** `apps/*` may depend on `packages/*`; `packages/*` may depend on other packages; **apps must never import from other apps.**
- Game engine code (`packages/games/*` `./engine`) may depend only on `core-math`, `shared-types`, and `game-engine-sdk` (§13.1–13.2).
- `packages/shared-types` is the **single source of truth for every type that crosses the network or a package boundary** (WS payloads, room metadata, engine interfaces). It must have zero runtime dependencies. Duplicate interface declarations in apps are a review-blocking violation.
- Workspace references use `workspace:*` and the `@ascii-game/` scope — never bare package names (`"shared-types"`) or relative paths across workspace boundaries.
- Shared third-party dependencies should be version-aligned across the workspace (one major per library; use pnpm `catalog:` when available).
- Every workspace package must be buildable and typecheckable in isolation (`tsc --noEmit`).

## 5. Code style and linting

- The shared `packages/eslint-config` **must actually run** in every workspace. Stub scripts (`"lint": "echo ..."`) are a standards violation — a pipeline stage that always passes is worse than no stage.
- Match the style of surrounding code; comments state constraints the code cannot (units, invariants, protocol quirks) — not narration of what the next line does.
- No committed generated artifacts (build output, `playwright-report/`, `test-results/`, `.log`/`.pid` files) — gitignore them.
- No dead code on main: unwired classes, unreachable branches, and duplicate exports are removed, not kept "for later" (later lives in [ROADMAP.md](./ROADMAP.md)).

## 6. Error handling and logging

- **No silent catch.** Every `catch` either handles the error meaningfully or logs it with context and rejects. `catch (e) {}` is review-blocking.
- Validate at every process boundary: WebSocket messages (schema-validated before touching engine code), environment variables (fail fast at startup with a named missing variable), and Redis payloads (tolerate absent/corrupt keys explicitly).
- Logs are **single-line JSON to stdout** (Docker collects them; no log files on the VPS): `{"timestamp", "service", "level": "INFO|WARN|ERROR", "message", "roomId?", "playerId?"}`. Use a shared logging helper — do not hand-assemble JSON template strings per service.

## 7. Testing requirements

- **Unit tests are mandatory** for any change to `packages/core-math`, `packages/game-engine-sdk`, or a game engine under `packages/games/*`. These are pure functions; "hard to test" is not available as an excuse here.
- **Golden-master determinism tests** are the regression gate for every engine: a fixed seed and scripted input sequence must reproduce a known state hash. Changing game balance intentionally means updating the golden master in the same PR, with the change called out.
- **Integration tests** cover the WS lifecycle per worker: connect → join → input → state broadcast → disconnect.
- **One E2E smoke path per app**, using `data-testid` selectors (never display copy — the UI is Vietnamese and copy changes must not break tests).
- CI must actually execute every suite it reports (§11). A `test` script that doesn't exist, or a suite that is skipped by default, may not appear as a green stage.
- New packages ship with tests from their first PR.

## 8. Security baseline

- **Identity is never a client-supplied value.** Player/host identity comes from a server-issued signed token (HMAC guest tokens until real accounts exist), verified on WS upgrade. Query-string identity is prohibited.
- **All inbound messages are schema-validated** before reaching game logic; unknown message types are dropped and logged.
- **Rate limiting** applies per connection on every worker, via the shared `core-socket` layer — not per-game ad-hoc implementations.
- **CORS** uses an explicit origin allowlist from configuration; wildcard `*` is prohibited outside local development.
- **Secrets** live in environment variables / CI secrets only. `.env.example` must list every variable the system reads, with placeholder values, and is updated in the same PR that introduces a new variable.
- **GitHub Actions are pinned by commit SHA** — never mutable tags (`@master`, `@v1`).
- Internal-only endpoints (`/metrics`, `/healthz`) must not be exposed through the public gateway.

## 9. Git and pull-request conventions

- Branches: `feat/<topic>`, `fix/<topic>`, `docs/<topic>`, `chore/<topic>`.
- Commits: imperative summary ≤ 72 chars; body explains *why*. One logical change per commit.
- Every PR: states what/why, lists how it was tested, and **checks the docs box** — "Docs updated, or no doc-visible behavior changed" (see §10). CI must be green to merge; no force-push to `main`.
- A PR that changes game balance, network payloads, ports, or service topology **must** update the corresponding canonical doc (§10.3) in the same PR.

## 10. Documentation standards

### 10.1 The Doc–Code Sync Rule

*(Replaces the retired "Zero-Compression Directive". That rule forbade restructuring the architecture document, which guaranteed drift; this rule targets the actual goal — no knowledge loss and no lies.)*

1. Docs describe **current behavior**. Aspirations, designs, and future work live in exactly one place: [ROADMAP.md](./ROADMAP.md).
2. Any PR that changes doc-visible behavior updates the affected docs **in the same PR**.
3. Docs may be restructured, condensed, or rewritten freely, provided no factual content is lost — displaced content moves to its correct home (usually the roadmap) or is deleted *because it was wrong*, with the correction noted.

### 10.2 Status labels

Every feature claim in any document carries one of:

| Label | Meaning |
|---|---|
| **Implemented** | Wired in, works, exercised by a test or verified manually |
| **Partial** | Exists but incomplete, unwired, or working only in some paths (say which) |
| **Planned** | Design exists; no code, or code is quarantined. Lives in ROADMAP |
| **Broken** | Code exists and is wired in, but does not work (link the finding/issue) |
| **Deprecated** | Being removed; do not build on it |

A checked checkbox / "Done" without evidence is prohibited. The pre-review README marked six broken features "Done"; this vocabulary exists so that cannot recur.

### 10.3 One canonical home per fact

| Fact | Canonical home | Everywhere else |
|---|---|---|
| Service list, ports, container topology | Root [README.md](../README.md) service table | Link to it; never restate port numbers |
| Tick rates, player caps, map sizes, balance values | `packages/game-configs/src/index.ts` (code is the doc) | Cite the file path; quote values only with a `(source: …)` tag |
| WS message types and payload shapes | `packages/shared-types` source + [ARCHITECTURE.md](../ARCHITECTURE.md) §Protocol | Link |
| Status vocabulary, README template | This document | — |
| Setup and run commands | Root README quickstart + [CONTRIBUTING.md](../CONTRIBUTING.md) | Package READMEs list only package-local scripts |
| Findings and evidence | [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md) (dated snapshot) | Reference by finding ID |
| Planned work | [ROADMAP.md](./ROADMAP.md) | Reference by item ID |

### 10.4 Per-package README template

Every directory under `apps/` and `packages/` maintains a `README.md` with exactly these sections:

```markdown
# @ascii-game/<name>

**Purpose** — 2–3 sentences: what this package/app does and where it sits in the system.

**Status** — one status label (§10.2) + one line of nuance if needed.

**Public API / Endpoints** — main exports (packages) or routes/ports (apps). No implementation detail.

**Usage** — one minimal, real snippet (packages) or the run command (apps).

**Scripts** — the package.json scripts that exist, one line each.

**Links** — root README · ARCHITECTURE.md section · related packages.
```

Keep them short. A README that restates code rots; one that orients and links survives.

### 10.5 Language and diagrams

- Canonical documentation language is **English** (matches the code, commit history, and tooling). Vietnamese translations may be added as clearly-marked supplementary sections, never as the only copy of a fact.
- Diagrams (ASCII or Mermaid) must depict the real deployed topology; service names in diagrams must match `docker-compose.yml` service names.

## 11. CI/CD standards

- Required pipeline stages, in order, all real: `install → typecheck → lint → test → build`. A stage may not exist unless it executes actual work (§5, §7).
- Deploys: images built and tagged (git SHA) in CI; target pulls tags; `docker compose up -d --wait` gated on `healthcheck`s; rollback = redeploy the previous tag. No `git reset --hard` + rebuild on production hosts.
- Actions pinned by SHA (§8). Deploy secrets documented (names only) in CONTRIBUTING.md.

## 12. Workflow: adding a new game

*(Replaced by §13.5 when Phase 1 landed; the old 5-step `game-logic-*`/`apps/game-servers/` workflow targeted the deleted legacy stack.)*

1. **Scaffold** — `bun scripts/new-game.ts <id> --title "…" --type REALTIME|TURN_BASED --tick <hz>`: creates `packages/games/<id>` (manifest/engine/client/test/README) and wires every `// docgen:registry` anchor (config registry, server registry, client registry).
2. **Types first** — fill in the game's state/input types (`shared-types/src/games/<id>.ts`) and zod input schema (`…/schemas/<id>.ts`); all balance goes in the manifest, never hardcoded in the engine (the zombie 500-vs-5000 cap divergence is the cautionary tale — F-20).
3. **Engine** — implement `initState / onPlayerJoin / onPlayerLeave / reduce / isGameOver` on `BaseGameEngine`; optionally `bot.ts` per [BOTS.md](./BOTS.md). Ship behavior tests + pinned goldens in the same PR (§7).
4. **Client** — implement the `ClientGameModule` (`renderFrame`, camera, input mapping); sprites are data in the manifest.
5. **Docs** — run `bun scripts/docgen.ts` (catalog/service tables, GAMES.md, CODEMAP.md, nginx.conf regenerate from the manifest you already wrote); update ROADMAP status — same PR (§10.1).

## 13. Amendments — **In force** (ROADMAP Phase 1 merged)

*Adopted with the Phase-1 foundation work ([FOUNDATION.md](./FOUNDATION.md)). Recorded as amendments (per §1) rather than folded into §2–§12 so the review trail stays legible; where an amendment contradicts older text above, the amendment wins.*

1. **§4 amendment (dependencies):** `zod` becomes `packages/shared-types`' single permitted runtime dependency (isomorphic; schemas colocated with the types they validate — FOUNDATION Decision D3). Game engine packages may additionally depend on `@ascii-game/game-engine-sdk`.
2. **§4 amendment (game packages):** per-game code consolidates to `packages/games/<gameId>` with the three-entrypoint `exports` map (`./manifest` data-only · `./engine` no DOM/React/Bun · `./client` may use DOM/React). Import discipline is lint-enforced (FOUNDATION §3.3).
3. **§3 amendment (state):** engine randomness is carried in `state.rngState` and rehydrated per `update`; engines are instantiated per room; instance fields may hold derived scratch only. Enforced by the golden harness's double-run and serialize round-trip rules (FOUNDATION §3.3, §9.1).
4. **§10 amendment (generated docs):** README's game catalog and service table, `docs/GAMES.md`, `docs/CODEMAP.md`, and `infra/nginx/nginx.conf` become **generated** by `scripts/docgen.ts`; hand-editing inside `docgen` markers is prohibited; `docgen --check` is a required CI stage. Every workspace `package.json` must carry a `description` (docgen input).
5. **§12 replacement:** the new-game workflow becomes `pnpm new-game <id> --type ... --tick ...` (scaffolder, FOUNDATION §7.2), then: fill in types + `reduce` + `renderFrame` (+ optional `bot.ts` per [BOTS.md](./BOTS.md)), record goldens, run docgen — all in the first PR.
6. **§8 amendment (identity):** player identity exists only as the HMAC guest token issued by the lobby and verified on WS upgrade; bot seats receive deterministic `bot:<roomId>:<seatIndex>` identities server-side (BOTS.md §1.5).
