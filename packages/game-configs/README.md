# @ascii-game/game-configs

**Purpose** — Central declarative configuration for every game in the universe. `GlobalGameRegistry` is the single source of truth for tick rates, player caps, room limits, map dimensions, and balance values (standards §10.3: the code here *is* the doc for those numbers).

**Status** — Implemented. It is the SSOT, but not all engines respect it yet: the zombie engine hardcodes a spawn cap that disagrees with `maxZombiesCount` defined here (review [F-20](../../docs/ARCHITECTURE_REVIEW.md)). Balance constants belong here, never in engine code.

**Public API / Endpoints**

- `GameRegistryConfig` — shape of one game's config: `gameId`, `gameTitle`, `gameType` (`TURN_BASED` | `LOCKSTEP_REALTIME`), `tickRateHz`, `maxPlayers`, `maxRoomsAllowed`, optional `mapDimensions`, and a `balanceSheet` of per-game constants.
- `GlobalGameRegistry` — the registry itself, keyed by game id: `starcraft-1`, `uno`, `zombie-invasion`, `aoe-1`. For concrete values, read `packages/game-configs/src/index.ts` directly — they are not restated in docs.

**Usage**

```ts
import { GlobalGameRegistry } from "@ascii-game/game-configs";

const config = GlobalGameRegistry["zombie-invasion"];
const tickIntervalMs = 1000 / config.tickRateHz;
const cap = config.balanceSheet.maxZombiesCount;
```

**Scripts**

- `lint` — run ESLint over `src/`.
- No tests yet (ROADMAP P0.3).

**Links**

- Root [README](../../README.md) · [Services and ports](../../README.md#services-and-ports)
- [ARCHITECTURE.md](../../ARCHITECTURE.md) · new-game workflow: [ENGINEERING_STANDARDS.md §12](../../docs/ENGINEERING_STANDARDS.md)
- Related: [`shared-types`](../shared-types/README.md) · `game-logic-*` packages
