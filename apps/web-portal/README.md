# web-portal

**Purpose** — Next.js (App Router) game client. `/lobby/[gameId]` talks to the lobby service to create/join rooms; the generic `/play/[roomCode]` shell (`components/GameShell.tsx`) opens the worker WebSocket with the lobby-issued credentials and renders whatever game the room runs — each game contributes only a lazy-loaded `ClientGameModule` (`games/registry.client.ts`).

**Status** — **Implemented.** One shell serves all four games (the 435-line per-game `join` page is gone). Connection details come exclusively from the lobby response (`wsUrl` + guest token, carried via `sessionStorage`, never in URLs) — the F-19 class of client-built localhost URLs is structurally gone. Interpolation, camera, and sprites come from `@ascii-game/game-client-sdk`, driven by each game's manifest.

**Public API / Endpoints** — routes:

- `/` — portal home.
- `/lobby/[gameId]` — room list + create-room form (name, visibility, bot seats where the manifest allows).
- `/play/[roomCode]` — the generic game shell: lobby roster + host START, then canvas gameplay.

Dev/start bind port 3001 ([service table](../../README.md#services-and-ports)). Env (optional in dev): `NEXT_PUBLIC_LOBBY_API_URL`, `NEXT_PUBLIC_LOBBY_WS_URL` — for a local production build these must be set at **build** time (Next.js inlines `NEXT_PUBLIC_*`).

**Usage**

```sh
pnpm dev   # from apps/web-portal
```

**Scripts**

- `dev` — `next dev -p 3001`
- `build` — `next build`
- `start` — `next start -p 3001`
- `lint` — `next lint` (real; F-22 fixed)

E2E: honest Playwright smoke in `e2e/` (data-testid selectors — F-23 fixed); run with the dev stack up: `E2E_STACK=1 pnpm exec playwright test`.

**Links** — [root README](../../README.md) · [ARCHITECTURE.md](../../ARCHITECTURE.md) · [game-client-sdk](../../packages/game-client-sdk/README.md) · `@ascii-game/ascii-renderer` · `@ascii-game/shared-types` · `@ascii-game/ui-ascii`
