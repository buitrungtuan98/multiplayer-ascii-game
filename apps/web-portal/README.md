# web-portal

**Purpose** — Next.js (App Router) game client. It talks to the lobby service to list/create rooms, opens a WebSocket to the game worker for the chosen room, and renders game state to HTML5 Canvas via `@ascii-game/ascii-renderer`.

**Status** — **Partial.** Pages render and the lobby flow works locally, but known client defects remain: calls to a nonexistent `renderer.clear()` ([review F-02](../../docs/ARCHITECTURE_REVIEW.md)), heartbeat `PONG` is never actually sent ([F-03](../../docs/ARCHITECTURE_REVIEW.md)), the default lobby WS URL is broken so `NEXT_PUBLIC_LOBBY_WS_URL` must be set ([F-04](../../docs/ARCHITECTURE_REVIEW.md)), and worker URLs are hardcoded `ws://localhost:<port>`, which breaks behind the gateway ([F-19](../../docs/ARCHITECTURE_REVIEW.md)). The e2e spec asserts wrong text selectors and committed `playwright-report/` artifacts exist in the tree ([F-23](../../docs/ARCHITECTURE_REVIEW.md)).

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
