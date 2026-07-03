// pnpm --filter @ascii-game/game-simulator simulate <gameId> [--bots 4] [--difficulty EASY]
//   [--seed 42] [--ticks 10000] [--runs 2]
// Exit code 1 on determinism failure (differing replay hashes across runs).

import type { BotDifficulty } from "@ascii-game/shared-types";
import { SimRegistry } from "./registry";
import { simulate } from "./simulate";

const [, , gameId, ...rest] = Bun.argv;
const arg = (name: string, fallback: string): string => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
};

const module_ = gameId ? SimRegistry[gameId] : undefined;
if (!module_) {
  console.error(`Usage: simulate <gameId> — known: ${Object.keys(SimRegistry).join(", ")}`);
  process.exit(2);
}

const bots = Array(parseInt(arg("bots", "2"), 10)).fill(arg("difficulty", "EASY") as BotDifficulty);
const seed = parseInt(arg("seed", "42"), 10);
const ticks = parseInt(arg("ticks", "1000"), 10);
const runs = parseInt(arg("runs", "2"), 10);

const results = Array.from({ length: runs }, () => simulate(module_, { seed, bots, ticks }));
for (const [i, r] of results.entries()) {
  console.log(`run ${i + 1}: replayHash=${r.replayHash} phase=${r.finalPhase} tick=${r.finalTick} seats=${r.seats}`);
}
const allEqual = results.every(r => r.replayHash === results[0].replayHash);
console.log(allEqual ? "DETERMINISM OK" : "DETERMINISM FAILURE: replay hashes differ");
process.exit(allEqual ? 0 : 1);
