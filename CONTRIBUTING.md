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

> `.env.example` is currently empty (review finding F-25; populating it is ROADMAP P0.4). Until then, this is the list:

| Variable | Used by | Purpose |
|---|---|---|
| `REDIS_URL` | lobby, workers | Redis connection (default `redis://localhost:6379`) |
| `PORT` | game-lobby | Lobby HTTP/WS port |
| `WORKER_PORT` | game workers | Worker HTTP/WS port |
| `NEXT_PUBLIC_LOBBY_API_URL` | web-portal | Lobby API base (default `/api-lobby` behind nginx) |
| `NEXT_PUBLIC_LOBBY_WS_URL` | web-portal | Lobby WS base — **required in dev**, the built-in default is broken (F-04) |
| `CF_TUNNEL_TOKEN_1`, `CF_TUNNEL_TOKEN_2` | docker-compose | Cloudflare Tunnel tokens |

Deploy pipeline GitHub secrets (names only, values never in the repo): `SERVER_HOST`, `SERVER_USER`, `SSH_PRIVATE_KEY`.

## Running

See the [README quickstart](./README.md#quickstart) for the three-terminal dev flow, `start_app.sh`, and `docker compose up`. Canonical ports: [README service table](./README.md#services-and-ports).

Monorepo commands (Turborepo): `pnpm build` · `pnpm lint` · `pnpm dev` · `pnpm clean`. (No `test` script exists yet — adding one is ROADMAP P0.2/P0.3.)

## Making changes

1. Branch from `main`: `feat/<topic>`, `fix/<topic>`, `docs/<topic>`, `chore/<topic>`.
2. Types first: anything crossing the network is declared in `packages/shared-types`; balance constants go in `packages/game-configs` — never hardcoded in engines.
3. Game-logic changes ship with unit/golden-master tests in the same PR (standards §7).
4. **Docs move with code** (standards §10.1): if your PR changes behavior, ports, payloads, or balance, update the canonical doc in the same PR and keep status labels honest.
5. Adding a whole game? Follow the 5-step workflow in standards §12.

## Pull requests

- Describe what/why and how you tested it.
- Confirm: *docs updated, or no doc-visible behavior changed*.
- CI must be green (once P0.2 lands, CI runs typecheck → lint → test → build for real).
- Never commit secrets, generated artifacts (`playwright-report/`, `test-results/`, `*.log`, `*.pid`), or stub scripts that fake a passing stage.
