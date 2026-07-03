// The new-game scaffolder (docs/FOUNDATION.md §7.2): STANDARDS §12's workflow as one
// command. Usage:
//   bun scripts/new-game.ts <game-id> --title "Chicken Invaders" --type LOCKSTEP_REALTIME --tick 30
// Creates packages/games/<id> (manifest/engine/client/bot stubs + tests + README),
// a shared-types types+schema file pair, inserts one line at every
// `// docgen:registry` anchor, appends a compose service, and reruns docgen.

import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, cpSync } from "fs";
import { join } from "path";
import { Topology } from "../packages/game-configs/src/index";

const ROOT = join(import.meta.dir, "..");
const [, , gameId, ...rest] = Bun.argv;
const arg = (name: string, fallback: string): string => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
};

if (!gameId || !/^[a-z0-9-]{3,24}$/.test(gameId)) {
  console.error("Usage: bun scripts/new-game.ts <game-id> [--title X] [--type LOCKSTEP_REALTIME|TURN_BASED] [--tick 30]");
  process.exit(2);
}
const dir = join(ROOT, "packages/games", gameId);
if (existsSync(dir)) {
  console.error(`packages/games/${gameId} already exists`);
  process.exit(2);
}

const title = arg("title", gameId);
const gameType = arg("type", "LOCKSTEP_REALTIME");
const tick = parseInt(arg("tick", gameType === "TURN_BASED" ? "0" : "30"), 10);
const port = Math.max(...Object.values(Topology.workers)) + 1;
const pascal = gameId.split("-").map(s => s[0].toUpperCase() + s.slice(1)).join("");

function insertAtAnchor(path: string, line: string): void {
  const abs = join(ROOT, path);
  const src = readFileSync(abs, "utf8");
  const anchor = /^(\s*)\/\/ docgen:registry.*$/m.exec(src);
  if (!anchor) {
    console.error(`ERROR: no // docgen:registry anchor in ${path}`);
    process.exit(1);
  }
  writeFileSync(abs, src.replace(anchor[0], `${anchor[1]}${line}\n${anchor[0]}`));
  console.log(`wired ${path}`);
}

function addDep(pkgPath: string): void {
  const abs = join(ROOT, pkgPath);
  const pkg = JSON.parse(readFileSync(abs, "utf8"));
  pkg.dependencies[`@ascii-game/game-${gameId}`] = "workspace:*";
  writeFileSync(abs, JSON.stringify(pkg, null, 2) + "\n");
}

// --- package skeleton (copies configs from the zombie exemplar) ----------------------

mkdirSync(join(dir, "src"), { recursive: true });
mkdirSync(join(dir, "test"), { recursive: true });
cpSync(join(ROOT, "packages/games/zombie-invasion/tsconfig.json"), join(dir, "tsconfig.json"));
cpSync(join(ROOT, "packages/games/zombie-invasion/.eslintrc.js"), join(dir, ".eslintrc.js"));

writeFileSync(join(dir, "package.json"), JSON.stringify({
  name: `@ascii-game/game-${gameId}`,
  version: "1.0.0",
  description: `${title}: manifest, engine, bot, and client module`,
  exports: {
    "./manifest": "./src/manifest.ts",
    "./engine": "./src/engine.ts",
    "./client": "./src/client.ts",
  },
  scripts: { lint: "eslint src/", typecheck: "tsc --noEmit", test: "bun test" },
  dependencies: {
    "@ascii-game/shared-types": "workspace:*",
    "@ascii-game/core-math": "workspace:*",
    "@ascii-game/game-engine-sdk": "workspace:*",
    "@ascii-game/game-client-sdk": "workspace:*",
    "@ascii-game/ascii-renderer": "workspace:*",
    zod: "^3.23.8",
  },
  devDependencies: {
    "@types/bun": "latest",
    typescript: "^5.4.0",
    "@ascii-game/typescript-config": "workspace:*",
    eslint: "^8.57.0",
    "@ascii-game/eslint-config": "workspace:*",
  },
}, null, 2) + "\n");

// --- shared-types stubs ---------------------------------------------------------------

writeFileSync(join(ROOT, `packages/shared-types/src/games/${gameId}.ts`), `import type { BaseGameState, Entity } from "../engine";

export interface ${pascal}Balance {
  // TODO: every balance constant the engine reads (never hardcode in the engine — F-33)
  exampleSpeedFixed: number;
}

export interface ${pascal}StateV2 extends BaseGameState {
  entities: Entity[];
  nextEntityId: number;
}

export type ${pascal}ClientInput = {
  type: "EXAMPLE_ACTION";
  playerId: string;
};
`);

writeFileSync(join(ROOT, `packages/shared-types/src/schemas/${gameId}.ts`), `import { z } from "zod";
import type { ${pascal}ClientInput } from "../games/${gameId}";

export const ${pascal}InputSchema: z.ZodType<${pascal}ClientInput> = z.object({
  type: z.literal("EXAMPLE_ACTION"),
  playerId: z.string().default(""),
}) as unknown as z.ZodType<${pascal}ClientInput>;
`);

// --- game module stubs ------------------------------------------------------------------

writeFileSync(join(dir, "src/manifest.ts"), `import type { GameManifest, ${pascal}Balance } from "@ascii-game/shared-types";
import type {} from "@ascii-game/shared-types/games/${gameId}";

export const manifest: GameManifest<${pascal}Balance> = {
  config: {
    gameId: "${gameId}",
    gameTitle: "${title}",
    gameType: "${gameType}" as GameManifest["config"]["gameType"],
    tickRateHz: ${tick},
    maxPlayers: 4,
    minPlayersToStart: 1,
    maxRoomsAllowed: 500,
    mapDimensions: { x: 100000, y: 100000 },
    balance: { exampleSpeedFixed: 1000 },
    seedPolicy: "RANDOM_PER_ROOM",
    persistence: "${gameType === "TURN_BASED" ? "REDIS_SNAPSHOT" : "EPHEMERAL"}",
  },
  docs: {
    description: "TODO: one-two sentences for the generated game catalog.",
    controls: [{ input: "TODO", action: "TODO" }],
    status: "Planned",
  },
  sprites: {
    EXAMPLE: { text: "[?]", color: "#33FF33" },
  },
};
`);

writeFileSync(join(dir, "src/engine.ts"), `import type { PRNG } from "@ascii-game/core-math";
import { BaseGameEngine, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type { BaseGameState, RoomInitConfig, Seat } from "@ascii-game/shared-types";
import type { ${pascal}Balance, ${pascal}ClientInput, ${pascal}StateV2 } from "@ascii-game/shared-types/games/${gameId}";
import { ${pascal}InputSchema } from "@ascii-game/shared-types/schemas/${gameId}";
import { manifest } from "./manifest";

export class ${pascal}Engine extends BaseGameEngine<${pascal}StateV2, ${pascal}ClientInput, ${pascal}Balance> {
  protected initState(_rng: PRNG): Omit<${pascal}StateV2, keyof BaseGameState> {
    return { entities: [], nextEntityId: 1 };
  }
  protected onPlayerJoin(_state: ${pascal}StateV2, _seat: Seat, _rng: PRNG): void {
    // TODO: spawn/deal for the new seat
  }
  protected onPlayerLeave(state: ${pascal}StateV2, seat: Seat): void {
    state.entities = state.entities.filter(e => e.ownerId !== seat.playerId);
  }
  protected reduce(state: ${pascal}StateV2, _inputs: ${pascal}ClientInput[], _tick: number, _rng: PRNG): ${pascal}StateV2 {
    // TODO: the simulation step
    return state;
  }
  protected isGameOver(_state: ${pascal}StateV2): boolean {
    return false;
  }
}

export const ${gameId.replace(/-([a-z0-9])/g, (_m, c: string) => c.toUpperCase())}Server: ServerGameModule<${pascal}StateV2, ${pascal}ClientInput, ${pascal}Balance> = {
  manifest,
  createEngine: (config: RoomInitConfig<${pascal}Balance>) => new ${pascal}Engine(config),
  inputSchema: ${pascal}InputSchema,
};
`);

writeFileSync(join(dir, "src/client.ts"), `import { Camera, type ClientGameModule, type RenderContext } from "@ascii-game/game-client-sdk";
import type { ${pascal}ClientInput, ${pascal}StateV2 } from "@ascii-game/shared-types/games/${gameId}";
import { manifest } from "./manifest";

export const ${gameId.replace(/-([a-z0-9])/g, (_m, c: string) => c.toUpperCase())}Client: ClientGameModule<${pascal}StateV2, ${pascal}ClientInput> = {
  manifest,
  createCamera: (w, h) => new Camera("TOPDOWN", 0, 0, Math.min(w, h) / 100),
  setupBackground(renderer) {
    renderer.clearBackground();
  },
  renderFrame(_rc: RenderContext<${pascal}StateV2>) {
    // TODO: draw entities via rc.camera.toScreen + rc.renderer.drawSprite
  },
  mapPointer: () => null,
  mapKey: () => null,
};
`);

writeFileSync(join(dir, "test/engine.test.ts"), `import { describe, expect, test } from "bun:test";
import { runGolden } from "@ascii-game/game-engine-sdk";
import type { RoomInitConfig } from "@ascii-game/shared-types";
import type { ${pascal}Balance } from "@ascii-game/shared-types/games/${gameId}";
import { ${pascal}Engine } from "../src/engine";
import { manifest } from "../src/manifest";

const CONFIG: RoomInitConfig<${pascal}Balance> = {
  roomId: "t", gameId: manifest.config.gameId,
  maxPlayers: manifest.config.maxPlayers,
  minPlayersToStart: manifest.config.minPlayersToStart,
  seed: 4242, balance: manifest.config.balance,
  mapDimensions: manifest.config.mapDimensions,
};

describe("${pascal}Engine", () => {
  test("golden master (pin the hash once the engine does something)", () => {
    const r = runGolden((c) => new ${pascal}Engine(c), CONFIG, {
      totalTicks: 60,
      inputsAt: (tick) => tick === 0
        ? [{ type: "SYS_JOIN", playerId: "p1", username: "p1", kind: "HUMAN" } as const,
           { type: "SYS_START", playerId: "p1" } as const]
        : [],
    });
    expect(r.doubleRunOk).toBe(true);
    expect(r.roundTripOk).toBe(true);
    console.log("${gameId.toUpperCase().replace(/-/g, "_")}_GOLDEN_HASH", r.hash);
  });
});
`);

writeFileSync(join(dir, "README.md"), `# @ascii-game/game-${gameId}

**Purpose** — ${title} as a foundation game package: manifest + engine + client module in one folder.

**Status** — Planned (scaffolded by \`scripts/new-game.ts\`; fill in types → reduce → renderFrame, then pin goldens).

**Public API / Endpoints** — \`./manifest\` · \`./engine\` · \`./client\`.

**Usage** — hosted by the generic worker via \`GAME_ID=${gameId}\`.

**Scripts** — \`lint\` · \`typecheck\` · \`test\`.

**Links** — [root README](../../../README.md) · [FOUNDATION.md](../../../docs/FOUNDATION.md) · [game-engine-sdk](../../game-engine-sdk/README.md).
`);

// --- registry wiring --------------------------------------------------------------------

const serverExport = `${gameId.replace(/-([a-z0-9])/g, (_m, c: string) => c.toUpperCase())}Server`;
const clientExport = `${gameId.replace(/-([a-z0-9])/g, (_m, c: string) => c.toUpperCase())}Client`;
insertAtAnchor("packages/game-configs/src/topology.ts", `"${gameId}": ${port},`);
insertAtAnchor("packages/game-configs/src/registry.ts", `"${gameId}": ${serverExport}Manifest,`);
// registry.ts needs the import too:
{
  const p = join(ROOT, "packages/game-configs/src/registry.ts");
  const src = readFileSync(p, "utf8");
  writeFileSync(p, src.replace(
    'import type { GameManifest } from "@ascii-game/shared-types";',
    `import type { GameManifest } from "@ascii-game/shared-types";\nimport { manifest as ${serverExport}Manifest } from "@ascii-game/game-${gameId}/manifest";`,
  ));
}
insertAtAnchor("apps/game-server/src/registry.server.ts", `"${gameId}": ${serverExport},`);
{
  const p = join(ROOT, "apps/game-server/src/registry.server.ts");
  const src = readFileSync(p, "utf8");
  writeFileSync(p, src.replace(
    /(import type { ServerGameModule } from "@ascii-game\/game-engine-sdk";)/,
    `$1\nimport { ${serverExport} } from "@ascii-game/game-${gameId}/engine";`,
  ));
}
insertAtAnchor("apps/web-portal/games/registry.client.ts",
  `"${gameId}": () => import("@ascii-game/game-${gameId}/client").then(m => m.${clientExport}),`);

addDep("packages/game-configs/package.json");
addDep("apps/game-server/package.json");
addDep("apps/web-portal/package.json");

appendFileSync(join(ROOT, "docker-compose.yml"), `
  game-worker-${gameId}:
    image: ascii-game-server:latest
    build:
      context: .
      dockerfile: Dockerfile
    command: ["bun", "run", "apps/game-server/src/index.ts"]
    container_name: ascii-game-worker-${gameId}
    restart: always
    environment:
      - GAME_ID=${gameId}
      - WORKER_PORT=${port}
      - REDIS_URL=redis://redis-state-engine:6379
    networks:
      - game-internal-net
    depends_on:
      - redis-state-engine
`);

console.log(`
Scaffolded ${gameId} on port ${port}. Next steps:
  1. pnpm install
  2. Fill in packages/shared-types/src/games/${gameId}.ts (+ schema) and the engine's reduce()
  3. cd packages/games/${gameId} && bun test   (pin the golden hash)
  4. bun scripts/docgen.ts                     (regenerate catalog/codemap/nginx)
`);
