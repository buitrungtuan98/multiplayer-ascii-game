# @ascii-game/server-runtime

**Purpose** — Everything a game worker needs besides the game itself ([FOUNDATION.md §4](../../docs/FOUNDATION.md)): the room FSM (`LOBBY → PLAYING → FINISHED`, host-only `START`), the unified tick driver (realtime / event-driven / turn-timer), seats and rosters (human + bot), disconnect grace + room GC, the validated input pipeline (zod envelope + per-game schema + token-bucket rate limit), HMAC guest-token issue/verify, Redis/memory room stores with per-game persistence policy, and shared telemetry/logging. Security lives here **once**, not per game (the point of ROADMAP 1.2–1.4).

**Status** — Implemented. Consumed by `apps/game-server` (workers) and `apps/game-lobby` (token issuance, stores).

**Public API / Endpoints** — `GameRuntime` (rooms, tick + ping intervals, snapshot restore) · `Room` · `issueGuestToken` / `verifyGuestToken` · `TokenBucket` · `RoomStore` (`RedisRoomStore`, `MemoryRoomStore`) · `Telemetry` · `createLogger`. Transport wiring (`Bun.serve`) stays in the app layer per [STANDARDS §2](../../docs/ENGINEERING_STANDARDS.md); this package only sees a narrow `RoomSocket` interface.

**Usage** — apps construct a `GameRuntime` with a `ServerGameModule` and forward socket open/message/close events; see `apps/game-server/src/server.ts` for the canonical wiring.

**Scripts** — `lint` · `typecheck` · `test` (unit with fake sockets + integration over real WebSockets).

**Links** — [root README](../../README.md) · [FOUNDATION.md](../../docs/FOUNDATION.md) · [game-engine-sdk](../game-engine-sdk/README.md) · [shared-types](../shared-types/README.md).
