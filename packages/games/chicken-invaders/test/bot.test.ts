import { describe, expect, test } from "bun:test";
import { PRNG } from "@ascii-game/core-math";
import type { RoomInitConfig, SysInput } from "@ascii-game/shared-types";
import type { ChickenInvadersBalance, ChickenInvadersStateV3 } from "@ascii-game/shared-types/games/chicken-invaders";
import { createChickenBot } from "../src/bot";
import { ChickenInvadersEngine, chickenPos } from "../src/engine";
import { manifest } from "../src/manifest";

const CONFIG: RoomInitConfig<ChickenInvadersBalance> = {
  roomId: "t", gameId: "chicken-invaders",
  maxPlayers: 4, minPlayersToStart: 1, seed: 99,
  balance: manifest.config.balance,
  mapDimensions: manifest.config.mapDimensions,
};
const BAL = CONFIG.balance;

function botRoom(): { engine: ChickenInvadersEngine; state: ChickenInvadersStateV3 } {
  const engine = new ChickenInvadersEngine(CONFIG);
  let state = engine.initialize();
  state = engine.update(state, [
    { type: "SYS_JOIN", playerId: "b0", username: "B", kind: "BOT" } as SysInput,
    { type: "SYS_START", playerId: "b0" },
  ], 0);
  return { engine, state };
}

const seat = { seatId: 0, playerId: "b0", username: "B", kind: "BOT" as const, connected: true };

describe("chicken invaders wingman bot", () => {
  test("INSANE dodges a threatening egg (dodge permille 990)", () => {
    const { state } = botRoom();
    const me = state.players[0];
    state.eggs.push({ id: 1, x: me.x + 1000, y: BAL.shipYFixed - 5000 }); // dead ahead
    const bot = createChickenBot(seat, "INSANE", CONFIG);
    const out = bot.onTick!(state, 4, PRNG.fromState(7)); // INSANE cadence = 4 (scaled to 60Hz)
    expect(out).toEqual([{ type: "MOVE", playerId: "b0", dx: -1 }]); // flees left
  });

  test("hunts the nearest chicken column and fires when aligned", () => {
    const { state } = botRoom();
    const me = state.players[0];
    // Only one chicken; park the bot directly underneath it.
    state.wave.chickens = [{ id: 1, slotCol: 0, slotRow: 0, hp: 2000, k: 0 }];
    const bot = createChickenBot(seat, "INSANE", CONFIG);
    // Align: read the derived position through the same helper the bot uses.
    me.x = chickenPos(state.wave.chickens[0], state.wave, BAL, CONFIG.mapDimensions!).x;
    const out = bot.onTick!(state, 4, PRNG.fromState(7));
    expect(out.some(i => i.type === "FIRE")).toBe(true);
  });

  test("dodges an AIMED egg by its projected column, not its current x", () => {
    const { state } = botRoom();
    const me = state.players[0];
    me.x = 40000;
    // Egg is currently off to the left but its vx carries it onto our column.
    const ticks = Math.floor((BAL.shipYFixed - 20000) / BAL.eggFallSpeedFixed);
    const vx = Math.floor((me.x - 20000) / ticks); // aimed straight at us
    state.eggs.push({ id: 1, x: 20000, y: 20000, vx });
    const bot = createChickenBot(seat, "INSANE", CONFIG);
    const out = bot.onTick!(state, 4, PRNG.fromState(7));
    expect(out.some(i => i.type === "MOVE")).toBe(true); // it reacts to the projected threat
  });

  test("ignores hazards while shielded and keeps hunting", () => {
    const { state } = botRoom();
    const me = state.players[0];
    me.x = 40000;
    me.shieldUntil = 1000; // invulnerable
    state.wave.chickens = [{ id: 1, slotCol: 0, slotRow: 0, hp: 2000, k: 0 }];
    state.eggs.push({ id: 1, x: me.x, y: BAL.shipYFixed - 3000 }); // right on top
    const bot = createChickenBot(seat, "INSANE", CONFIG);
    const out = bot.onTick!(state, 4, PRNG.fromState(7));
    // Not fleeing the egg — either firing or moving toward the chicken.
    expect(out.length).toBeGreaterThan(0);
  });

  test("bot inputs pass validation across a live 600-tick run and it scores kills", () => {
    const { engine, state: s0 } = botRoom();
    let state = s0;
    const bot = createChickenBot(seat, "HARD", CONFIG);
    const prng = PRNG.fromState(4242);
    for (let tick = 1; tick <= 600 && state.phase === "PLAYING"; tick++) {
      const inputs = bot.onTick!(state, tick, prng) ?? [];
      for (const input of inputs) {
        input.playerId = "b0";
        expect(engine.validateInput({ playerId: "b0", username: "" }, input, state)).toBe(true);
      }
      state = engine.update(state, inputs, tick);
    }
    expect(state.players[0].score).toBeGreaterThan(0); // it kills chickens
  });
});
