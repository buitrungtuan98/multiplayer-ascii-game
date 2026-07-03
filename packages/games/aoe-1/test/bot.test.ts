import { describe, expect, test } from "bun:test";
import { PRNG } from "@ascii-game/core-math";
import type { RoomInitConfig, SysInput } from "@ascii-game/shared-types";
import type { AoeBalance, AoeStateV2 } from "@ascii-game/shared-types/games/aoe-1";
import { createAoeBot } from "../src/bot";
import { AoeEngine } from "../src/engine";
import { manifest } from "../src/manifest";

const CONFIG: RoomInitConfig<AoeBalance> = {
  roomId: "t", gameId: "aoe-1",
  maxPlayers: 8, minPlayersToStart: 1, seed: 4242,
  balance: manifest.config.balance,
  mapDimensions: manifest.config.mapDimensions,
};

function botMatch(): { engine: AoeEngine; state: AoeStateV2 } {
  const engine = new AoeEngine(CONFIG);
  let state = engine.initialize();
  state = engine.update(state, [
    { type: "SYS_JOIN", playerId: "b0", username: "B0", kind: "BOT" } as SysInput,
    { type: "SYS_JOIN", playerId: "b1", username: "B1", kind: "BOT" } as SysInput,
    { type: "SYS_START", playerId: "b0" },
  ], 0);
  return { engine, state };
}

const seat = (id: number, p: string) =>
  ({ seatId: id, playerId: p, username: p, kind: "BOT" as const, connected: true });

describe("aoe rts bot", () => {
  test("ECONOMY: sends idle villagers to trees and queues training", () => {
    const { state } = botMatch();
    const bot = createAoeBot(seat(0, "b0"), "INSANE", CONFIG); // cadence 5, no mistakes
    const out = bot.onTick!(state, 5, PRNG.fromState(7));
    const gathers = out.filter(i => i.type === "GATHER");
    expect(gathers.length).toBe(CONFIG.balance.villagerCount); // all 3 idle villagers
    expect(out.some(i => i.type === "TRAIN" && i.unit === "VILLAGER")).toBe(true);
  });

  test("full INSANE-vs-EASY match runs to a Town Center kill (liveness + valid inputs)", () => {
    const { engine, state: s0 } = botMatch();
    let state = s0;
    const bots = [
      { p: "b0", c: createAoeBot(seat(0, "b0"), "INSANE", CONFIG), prng: PRNG.fromState(11) },
      { p: "b1", c: createAoeBot(seat(1, "b1"), "EASY", CONFIG), prng: PRNG.fromState(22) },
    ];
    for (let tick = 1; tick <= 6000 && state.phase === "PLAYING"; tick++) {
      const inputs = [];
      for (const b of bots) {
        for (const input of b.c.onTick!(state, tick, b.prng) ?? []) {
          input.playerId = b.p;
          if (engine.validateInput({ playerId: b.p, username: "" }, input, state)) {
            inputs.push(input);
          }
        }
      }
      state = engine.update(state, inputs, tick);
    }
    expect(state.phase).toBe("FINISHED");
    expect(state.winnerId).toBe("b0"); // INSANE builds faster and attacks at tick 300
    expect(state.eliminated).toEqual(["b1"]);
  }, 30_000);
});
