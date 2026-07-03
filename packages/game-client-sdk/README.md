# @ascii-game/game-client-sdk

**Purpose** — The browser-side counterpart of the engine SDK ([FOUNDATION.md §5](../../docs/FOUNDATION.md)): `GameSocket` (reconnecting WS with internal PING→PONG), `InterpolationBuffer` (tick-rate-driven state interpolation between server frames), `Camera` (ISO / TOPDOWN projections), the manifest-driven sprite loader, and the `ClientGameModule` contract each game implements for the generic `GameShell`.

**Status** — Implemented. Consumed by `apps/web-portal` (the shell) and every game's `./client` entrypoint.

**Public API / Endpoints** — `ClientGameModule` / `RenderContext` · `GameSocket` · `InterpolationBuffer` / `interpolateEntity` · `Camera` · `loadSprites` / `frameSpriteId`.

**Usage** — a game exports a `ClientGameModule` (camera config, background painter, `renderFrame`, pointer/key mapping); the portal's `games/registry.client.ts` lazy-loads it by `gameId`.

**Scripts** — `lint` · `typecheck` · `test`.

**Links** — [root README](../../README.md) · [FOUNDATION.md](../../docs/FOUNDATION.md) · [ascii-renderer](../ascii-renderer/README.md) · `apps/web-portal/components/GameShell.tsx`.
