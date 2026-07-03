# Contributing

Rules of the road live in [docs/ENGINEERING_STANDARDS.md](./docs/ENGINEERING_STANDARDS.md) — read at least §3 (determinism), §7 (testing), and §10 (documentation) before your first PR. This file only gets you running.

## Setup

Prerequisites: **Node ≥ 18**, **pnpm ≥ 8** (repo pins `pnpm@8.15.4`), **Bun** (game servers), and a local **Redis** (native or Docker).

```bash
git clone <repo> && cd multiplayer-ascii-game
pnpm install
cp .env.example .env
```

### Environment variables

`.env.example` lists every variable the system reads, with placeholders — it is the canonical list. In dev, all variables are optional: the portal defaults to `localhost:8080` for the lobby (F-04 fixed), servers default to local Redis, and `GUEST_TOKEN_SECRET` falls back to a dev-only value (it is **required** in production — token issuance and verification refuse to run without it). Workers select their game via `GAME_ID` (a `ManifestRegistry` key).

Deploy pipeline GitHub secrets (names only, values never in the repo) — **the single source of truth; nothing is hand-managed on the VPS**:

| Secret | Required | Purpose |
|---|---|---|
| `SERVER_HOST` / `SERVER_USER` / `SSH_PRIVATE_KEY` | yes | ssh target + key |
| `SERVER_PORT` | no (default 22) | custom sshd port |
| `SERVER_HOST_KEY` | no | pinned host key (avoids trust-on-first-scan); **with a custom port use the `[host]:port ssh-ed25519 AAAA…` form**, exactly as `ssh-keyscan -p <port> -H <host>` prints it |
| `GUEST_TOKEN_SECRET` | yes | HMAC secret — the deploy fails fast if unset |
| `CF_TUNNEL_TOKEN_1` / `CF_TUNNEL_TOKEN_2` | yes for the tunnel | cloudflared tokens |
| `PUBLIC_ORIGIN` / `CORS_ORIGINS` | yes | public https origin (wsUrl scheme + CORS allowlist) |
| `GHCR_PULL_TOKEN` | no | `read:packages` PAT; the workflow logs the VPS into GHCR with it (leave unset if the packages are public) |

Each deploy rewrites the VPS `.env` from these secrets and `infra/scripts/deploy.sh` appends the `TAG=` line — see `.github/workflows/deploy.yml`. Production images are **linux/arm64** (built natively on GitHub's arm64 runners to match the VPS); on an amd64 machine, use the compose `build:` sections instead of pulling the GHCR tags.

**Uptime monitoring (one-time, free):** point UptimeRobot / healthchecks.io at `https://<domain>/healthz-gateway` (nginx self-check; any worker outage also surfaces as gameplay errors, but this catches the edge dying). **Bandwidth/latency check:** `bun infra/scripts/load-probe.ts` against the dev stack — record findings in the ROADMAP 2g row.

## Running

See the [README quickstart](./README.md#quickstart) for the three-terminal dev flow, `start_app.sh`, and `docker compose up`. Canonical ports: [README service table](./README.md#services-and-ports).

Monorepo commands (Turborepo): `pnpm build` · `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm dev` · `pnpm clean` · `pnpm docgen` (regenerates the generated docs + nginx.conf) · `pnpm new-game <id>` (scaffolds a game package). CI runs typecheck → lint → test → build → `docgen --check`; the `test` stage includes the golden-master determinism suites (changing balance intentionally means re-pinning the golden hash in the same PR, standards §7), and the docgen stage fails if a manifest/topology change was committed without regenerating (standards §13.4).

## Making changes

1. Branch from `main`: `feat/<topic>`, `fix/<topic>`, `docs/<topic>`, `chore/<topic>`.
2. Types first: anything crossing the network is declared in `packages/shared-types`; balance constants go in `packages/game-configs` — never hardcoded in engines.
3. Game-logic changes ship with unit/golden-master tests in the same PR (standards §7).
4. **Docs move with code** (standards §10.1): if your PR changes behavior, ports, payloads, or balance, update the canonical doc in the same PR and keep status labels honest.
5. Adding a whole game? Start with `pnpm new-game <id>` and follow the workflow in standards §12.

## Pull requests

- Describe what/why and how you tested it.
- Confirm: *docs updated, or no doc-visible behavior changed*.
- CI must be green — every stage (typecheck → lint → test → build → docgen `--check`) executes real work.
- Never commit secrets, generated artifacts (`playwright-report/`, `test-results/`, `*.log`, `*.pid`), or stub scripts that fake a passing stage.
