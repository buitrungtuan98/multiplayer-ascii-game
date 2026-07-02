# web-portal

**Purpose** — Next.js (App Router) game client. It talks to the lobby service to list/create rooms, opens a WebSocket to the game worker for the chosen room, and renders game state to HTML5 Canvas via `@ascii-game/ascii-renderer`.

**Status** — **Partial.** The client compiles (it previously contained syntactically invalid escaped template literals — [F-42](../../docs/ARCHITECTURE_REVIEW.md)), renders, and plays all four games locally: `clearForeground()` is used (F-02 fixed), PONG is sent (F-03 fixed), and the lobby URLs have working dev defaults (F-04 fixed — `NEXT_PUBLIC_*` env vars are optional in dev). Still broken for production: worker URLs are hardcoded `ws://localhost:<port>` ([F-19](../../docs/ARCHITECTURE_REVIEW.md), ROADMAP 1.5). The e2e spec is quarantined pending a rewrite (F-23, ROADMAP 1.8).

**Public API / Endpoints** — routes:

- `/` — portal home.
- `/lobby/[gameId]` — room list + create-room form (lobby API/WS).
- `/join/[roomCode]` — in-game view; connects to the game worker via `WS /ws-connect`.

Dev/start bind port 3001, which is listed in the canonical [service table](../../README.md#services-and-ports). Env: `NEXT_PUBLIC_LOBBY_API_URL`, `NEXT_PUBLIC_LOBBY_WS_URL` (required — see F-04).

**Usage**

```sh
pnpm dev   # from apps/web-portal
```

**Scripts**

- `dev` — `next dev -p 3001`
- `build` — `next build`
- `start` — `next start -p 3001`
- `lint` — echo stub, runs nothing (F-22)

(No script runs the Playwright e2e suite; the spec in `e2e/` is currently unreliable — F-23.)

**Links** — [root README](../../README.md) · [ARCHITECTURE.md](../../ARCHITECTURE.md) · [review findings](../../docs/ARCHITECTURE_REVIEW.md) · `@ascii-game/ascii-renderer` · `@ascii-game/shared-types` · `@ascii-game/ui-ascii`
