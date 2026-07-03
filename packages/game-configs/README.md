# @ascii-game/game-configs

**Purpose** — The canonical registry (standards §10.3): `ManifestRegistry` aggregates every game's `GameManifest` (config, balance, docs metadata, sprites — authored in `packages/games/<id>/src/manifest.ts`), and `Topology` is the single source for worker ports and WS paths. The lobby validates against it, workers select from it, clients render from it, and `scripts/docgen.ts` generates the README tables, `docs/GAMES.md`, `docs/CODEMAP.md`, and `infra/nginx/nginx.conf` from it — the doc–code mapping in one place.

**Status** — Implemented. (`GlobalGameRegistry` and the balance-vs-engine drift class, F-33/F-20, are gone — balance now reaches engines only via `RoomInitConfig`.)

**Public API / Endpoints**

- `ManifestRegistry` — `Record<gameId, GameManifest>`, keyed by `zombie-invasion`, `uno`, `aoe-1`, `starcraft-1`. Extended by `scripts/new-game.ts` via the `// docgen:registry` anchor.
- `Topology` — worker port map + `workerWsUrl(gameId, publicOrigin?)` (dev: `ws://localhost:<port>`; prod: `wss://<origin>/ws/<gameId>/`).

**Usage**

```ts
import { ManifestRegistry, workerWsUrl } from "@ascii-game/game-configs";

const manifest = ManifestRegistry["zombie-invasion"];
const tickIntervalMs = 1000 / manifest.config.tickRateHz;
const wsUrl = workerWsUrl("zombie-invasion", process.env.PUBLIC_ORIGIN);
```

**Scripts** — `lint` · `typecheck`.

**Links**

- Root [README](../../README.md) · [Services and ports](../../README.md#services-and-ports) (generated from `Topology`)
- [docs/GAMES.md](../../docs/GAMES.md) (generated from the manifests) · new-game workflow: [ENGINEERING_STANDARDS.md §12](../../docs/ENGINEERING_STANDARDS.md)
- Related: [`shared-types`](../shared-types/README.md) · `packages/games/*`
